import {
  BeatportArtistType,
} from './types.js';

import {
  normalizeTrackTitle,
} from '#normalizer';

import {
  normalizeAlbumInfo,
  normalizePublisherInfo,
  normalizeTrackInfo,
} from '#shared-types';

import {
  slugify,
  tryParsePositiveInteger,
} from '#tools';

import type {
  BeatportAlbumInfo,
  BeatportPublisherInfo,
  BeatportSearchResultTrackInfo,
  BeatportTrackInfo,
} from './types.js';

import type {
  AlbumInfo,
  PublisherInfo,
  TrackInfo,
} from '#shared-types';

/**
 * Roles that identify primary (non-remixer) artists in Beatport payloads.
 */
const primaryArtistRoles = [
  BeatportArtistType.Artist,
] as const;

/**
 * Roles that identify track remixers in Beatport payloads.
 *
 * Beatport may classify remixers either as regular remixers or as
 * Beatsource remixers. Both roles are mapped to canonical `remixers`.
 */
const remixerArtistRoles = [
  BeatportArtistType.Remixer,
  BeatportArtistType.Beatsource_Remixer,
] as const;

/**
 * Extracts artist names whose Beatport roles match one of the requested roles.
 *
 * The helper is intentionally generic because Beatport search-result and
 * detailed-track payloads represent artist names and roles with different
 * property names. Callers provide accessors for those fields while this
 * function owns the common role-filtering and name-extraction behavior.
 *
 * @typeParam T - Artist entry type returned by a specific Beatport payload.
 * @param artists - Artist entries from a Beatport payload.
 * @param artistRoles - Roles whose artists should be included in the result.
 * @param getArtistRole - Returns the Beatport role assigned to an artist entry.
 * @param getArtistName - Returns the display name of an artist entry.
 * @returns Names of artists assigned to one of `artistRoles`, in payload order.
 */
function getBeatportArtistNamesByRole<T>(
  artists: readonly T[],
  artistRoles: readonly BeatportArtistType[],
  getArtistRole: (artist: T) => BeatportArtistType,
  getArtistName: (artist: T) => string,
): string[] {
  return artists
    .filter((artist) => artistRoles.includes(getArtistRole(artist)))
    .map((artist) => getArtistName(artist));
}

/**
 * Returns the original Beatport media URL without an image-size transform.
 *
 * Beatport image URLs may include either concrete dimensions, such as
 * `/image_size/1400x1400/`, or dynamic placeholders, such as
 * `/image_size/{w}x{h}/`. The first matching size transform is replaced
 * with the original `/image/` resource path.
 *
 * URLs without a matching image-size transform are returned unchanged.
 *
 * When `imageUrl` is `null` or `undefined`, the function returns
 * `undefined` without attempting URL normalization.
 *
 * @param imageUrl - Beatport image or waveform URL to normalize, when available.
 * @returns URL with the supported image-size transform replaced, the unchanged
 * input URL when no matching transform is present, or `undefined` when no URL
 * was provided.
 */
function getBeatportOriginalImageUrl(imageUrl: string): string;
function getBeatportOriginalImageUrl(
  imageUrl: string | null | undefined,
): string | undefined;
function getBeatportOriginalImageUrl(
  imageUrl: string | null | undefined,
): string | undefined {
  return imageUrl?.replace(
    /\/image_size\/(?:\d+|\{w\})x(?:\d+|\{h\})\//u,
    '/image/',
  );
}

/**
 * Maps a Beatport search-result track entry to canonical `TrackInfo`.
 *
 * This function performs source-specific field mapping and delegates final
 * canonical value normalization to `normalizeTrackInfo()`.
 *
 * The first genre entry is mapped to canonical `genre`, and the second,
 * when present, to canonical `subgenre`. Further entries are ignored.
 *
 * The optional Beatport `length` field is already expressed in milliseconds
 * and is mapped unchanged to canonical `details.durationMs`.
 *
 * The function does not log and does not validate the resulting output schema.
 *
 * @param trackEntry - Beatport search result track object.
 * @param domainUrl - Beatport domain URL used to build the canonical track URL.
 * @returns Canonical `TrackInfo`, or `undefined` when the mapped value cannot be normalized.
 */
export function mapBeatportSearchResultTrackToTrackInfo(
  trackEntry: BeatportSearchResultTrackInfo,
  domainUrl: string,
): TrackInfo | undefined {
  const artists = getBeatportArtistNamesByRole(
    trackEntry.artists,
    primaryArtistRoles,
    (artist) => artist.artist_type_name,
    (artist) => artist.artist_name,
  );

  const remixers = getBeatportArtistNamesByRole(
    trackEntry.artists,
    remixerArtistRoles,
    (artist) => artist.artist_type_name,
    (artist) => artist.artist_name,
  );

  const [genreEntry, subgenreEntry] = trackEntry.genre;
  const genre = genreEntry?.genre_name;
  const subgenre = subgenreEntry?.genre_name;

  const details = (trackEntry.length === undefined) ? undefined : { durationMs: trackEntry.length };

  return normalizeTrackInfo({
    url: new URL(
      `/track/${slugify(trackEntry.track_name)}/${trackEntry.track_id}`,
      domainUrl,
    ),
    artists,
    title: normalizeTrackTitle(
      trackEntry.track_name,
      trackEntry.mix_name,
    ),
    remixers,
    released: trackEntry.release_date,
    bpm: trackEntry.bpm,
    isrc: trackEntry.isrc,
    genre,
    subgenre,
    details,
  });
}

/**
 * Maps a Beatport album payload to canonical `AlbumInfo`.
 *
 * This function performs source-specific field mapping and delegates final
 * canonical value normalization to `normalizeAlbumInfo()`. It does not log and
 * does not validate the resulting output schema.
 *
 * The supplied track number is retained only when it is a positive integer;
 * otherwise, it is omitted from the normalized album information.
 *
 * @param albumData - Beatport album object.
 * @param albumUrl - Canonical Beatport album URL.
 * @param trackNumber - Track number within the album.
 * @returns Canonical `AlbumInfo`, or `undefined` when the mapped value cannot be normalized.
 */
export function mapBeatportAlbumToAlbumInfo(
  albumData: BeatportAlbumInfo,
  albumUrl: URL,
  trackNumber: number,
): AlbumInfo | undefined {
  const artists = getBeatportArtistNamesByRole(
    albumData.artists,
    primaryArtistRoles,
    (artist) => artist.type,
    (artist) => artist.name,
  );

  return normalizeAlbumInfo({
    artists,
    title: albumData.release_name,
    catalogNumber: albumData.catalog_number,
    trackNumber: tryParsePositiveInteger(trackNumber),
    trackTotal: albumData.track_count,
    url: albumUrl,
    artwork: getBeatportOriginalImageUrl(albumData.image_url),
  });
}

/**
 * Maps a Beatport publisher payload to canonical `PublisherInfo`.
 *
 * This function performs source-specific field mapping and delegates final
 * canonical value normalization to `normalizePublisherInfo()`. It does not log and
 * does not validate the resulting output schema.
 *
 * A `null` Beatport `image_url` is mapped to an omitted canonical `logotype`.
 *
 * @param publisherData - Beatport publisher object.
 * @param publisherUrl - Canonical Beatport publisher URL.
 * @returns Canonical `PublisherInfo`, or `undefined` when the mapped value cannot be normalized.
 */
export function mapBeatportPublisherToPublisherInfo(
  publisherData: BeatportPublisherInfo,
  publisherUrl: URL,
): PublisherInfo | undefined {
  return normalizePublisherInfo({
    name: publisherData.name,
    url: publisherUrl,
    logotype: getBeatportOriginalImageUrl(publisherData.image_url),
  });
}

/**
 * Maps a Beatport full-track payload to canonical `TrackInfo`.
 *
 * This function performs source-specific field mapping and delegates final
 * canonical value normalization to `normalizeTrackInfo()`.
 *
 * Beatport's `track_length_ms` field is mapped unchanged to canonical
 * `details.durationMs`.
 *
 * Only artists with the `Artist` role are mapped to canonical `artists`.
 * Both `Remixer` and `Beatsource Remixer` roles are mapped to `remixers`.
 * Other artist roles are ignored.
 *
 * The optional `album` and `publisher` inputs are included in the canonical
 * track information only when valid normalized values are available.
 *
 * The function does not log and does not validate the resulting output schema.
 *
 * @param trackData - Beatport full track object.
 * @param trackUrl - Canonical Beatport track URL.
 * @param album - Canonical mapped album info.
 * @param publisher - Canonical mapped publisher info.
 * @returns Canonical `TrackInfo`, or `undefined` when the mapped value cannot be normalized.
 */
export function mapBeatportTrackToTrackInfo(
  trackData: BeatportTrackInfo,
  trackUrl: URL,
  album: AlbumInfo | undefined,
  publisher: PublisherInfo | undefined,
): TrackInfo | undefined {
  const artists = getBeatportArtistNamesByRole(
    trackData.artists,
    primaryArtistRoles,
    (artist) => artist.type,
    (artist) => artist.name,
  );

  const remixers = getBeatportArtistNamesByRole(
    trackData.artists,
    remixerArtistRoles,
    (artist) => artist.type,
    (artist) => artist.name,
  );

  return normalizeTrackInfo({
    url: trackUrl,
    artists,
    title: normalizeTrackTitle(trackData.track_name, trackData.mix_name),
    remixers,
    released: trackData.release.release_date,
    genre: trackData.genre.name,
    subgenre: trackData.genre.sub_genre?.name,
    bpm: trackData.bpm,
    key: trackData.key,
    isrc: trackData.isrc,
    ufid: `track-${trackData.track_id}`,
    waveform: getBeatportOriginalImageUrl(trackData.track_waveform_url),
    publisher,
    album,
    details: {
      durationMs: trackData.track_length_ms,
    },
  });
}
