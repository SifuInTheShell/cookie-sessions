// Suno lookup: a public song's cover, audio, length and lyrics from Suno's song data.
// Like MozartAI this is the data Suno's own website uses, not a documented API, so it can change.
import { HttpsError } from 'firebase-functions/v2/https';

const API = 'https://studio-api.prod.suno.com/api/clip/';
const SONG_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ASSETS = /^https:\/\/cdn\d*\.suno\.ai\//;

// Accepts song pages (suno.com/song/UUID, also the older app.suno.ai) and short links (suno.com/s/CODE).
export function sunoLink(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || !/^(www\.|app\.)?suno\.(com|ai)$/.test(u.hostname)) return null;
  const m = u.pathname.match(/^\/(s|song)\/([A-Za-z0-9-]{4,64})\/?$/);
  if (!m) return null;
  if (m[1] === 's') return { share: m[2] };
  return SONG_ID.test(m[2]) ? { songId: m[2] } : null;
}

export async function sunoSong(url, fetchImpl = fetch) {
  const link = sunoLink(url);
  if (!link) throw new HttpsError('invalid-argument', 'This is not a Suno song link.');
  let songId = link.songId;
  if (!songId) {
    // A short link answers with a redirect to the song page.
    const shared = await fetchImpl(`https://suno.com/s/${link.share}`, { redirect: 'manual' });
    songId = (shared.headers.get('location') || '').match(/\/song\/([0-9a-f-]{36})/i)?.[1];
    if (!songId || !SONG_ID.test(songId)) throw new HttpsError('not-found', 'Suno does not know this song link.');
  }
  const response = await fetchImpl(API + songId);
  if (response.status === 404 || response.status === 403) throw new HttpsError('not-found', 'Suno does not show this song. Only published songs work.');
  if (!response.ok) throw new HttpsError('unavailable', 'Suno is not answering right now.');
  const clip = await response.json();
  if (clip?.is_public === false) throw new HttpsError('not-found', 'Suno does not show this song. Only published songs work.');
  const asset = value => typeof value === 'string' && ASSETS.test(value) ? value : '';
  // Suno now blocks its plain MP3 and MP4 for other sites, and the files in media_urls are encrypted for
  // Suno's own player. Only an open MP3 is used; otherwise hosts play the song from Suno's page.
  const lyrics = typeof clip.metadata?.prompt === 'string' && clip.metadata.prompt.includes('\n') ? clip.metadata.prompt.slice(0, 8000) : '';
  return {
    title: String(clip.title || '').slice(0, 200),
    artist: String(clip.display_name || clip.handle || '').slice(0, 100),
    cover: asset(clip.image_large_url) || asset(clip.image_url),
    audio: /\.mp3(\?|$)/i.test(clip.audio_url || '') ? asset(clip.audio_url) : '',
    duration: Number(clip.metadata?.duration) || 0,
    lyrics,
    // Suno's own embeddable player: how a Suno song plays on another site now that its files are protected.
    embed: `https://suno.com/embed/${songId}`
  };
}
