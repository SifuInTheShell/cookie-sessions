// Checks the Suno lookup against a fake Suno. Run: npm test (in functions/)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sunoLink, sunoSong } from '../suno.js';

const SONG = 'b657d29a-5a39-4d01-9e4f-a427277c6db7';
// Shaped like Suno's song data; the lyrics are made-up placeholders.
const CLIP = {
  id: SONG, title: 'Shadowland', display_name: 'SomeArtist', handle: 'someartist', is_public: true,
  audio_url: 'https://studio-api.prod.suno.com/api/forbidden',
  video_url: `https://cdn1.suno.ai/${SONG}.mp4`,
  media_urls: [{ url: `https://d2lwuy8qc234o3.cloudfront.net/1/clip/${SONG}.m4a`, content_type: 'm4a-opus', delivery: 'progressive', encoding: '1.0.0' }],
  image_url: 'https://cdn2.suno.ai/cover.jpeg', image_large_url: 'https://cdn2.suno.ai/cover-large.jpeg',
  metadata: { duration: 275.2, prompt: '[Verse]\nPlaceholder line one\nPlaceholder line two' }
};

function fakeSuno({ location = `https://suno.com/song/${SONG}`, status = 200, body = CLIP } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.startsWith('https://suno.com/s/')) return { status: 307, headers: new Headers(location ? { location } : {}) };
    return { ok: status === 200, status, json: async () => body };
  };
  return { calls, fetchImpl };
}

test('Suno song pages and short links are recognised; anything else is not', () => {
  assert.deepEqual(sunoLink(`https://suno.com/song/${SONG}`), { songId: SONG });
  assert.deepEqual(sunoLink(`https://app.suno.ai/song/${SONG}/`), { songId: SONG });
  assert.deepEqual(sunoLink('https://suno.com/s/AbC123xyz'), { share: 'AbC123xyz' });
  assert.equal(sunoLink(`http://suno.com/song/${SONG}`), null);
  assert.equal(sunoLink(`https://suno.com.evil.test/song/${SONG}`), null);
  assert.equal(sunoLink('https://suno.com/song/not-a-uuid'), null);
  assert.equal(sunoLink('https://mozartai.com/s/in63aYs1lNAR'), null);
});

test('a public Suno song gives title, large cover, playable audio, length and lyrics', async () => {
  const suno = fakeSuno();
  const song = await sunoSong(`https://suno.com/song/${SONG}`, suno.fetchImpl);
  assert.deepEqual(song, {
    title: 'Shadowland', artist: 'SomeArtist', cover: 'https://cdn2.suno.ai/cover-large.jpeg',
    audio: '', duration: 275.2, lyrics: '[Verse]\nPlaceholder line one\nPlaceholder line two',
    embed: `https://suno.com/embed/${SONG}`
  });
  assert.equal(suno.calls[0].url, `https://studio-api.prod.suno.com/api/clip/${SONG}`);
  // A short link goes through its redirect first.
  const short = fakeSuno();
  await sunoSong('https://suno.com/s/AbC123xyz', short.fetchImpl);
  assert.equal(short.calls[0].init.redirect, 'manual');
  assert.equal(short.calls[1].url, `https://studio-api.prod.suno.com/api/clip/${SONG}`);
});

test('Suno audio: only an open MP3 is used, never the blocked MP4 or the encrypted media files', async () => {
  // As Suno serves it now: forbidden MP3, blocked MP4, encrypted m4a for its own player.
  assert.equal((await sunoSong(`https://suno.com/song/${SONG}`, fakeSuno().fetchImpl)).audio, '', 'no player rather than a dead one');
  const openMp3 = { ...CLIP, audio_url: `https://cdn1.suno.ai/${SONG}.mp3` };
  assert.equal((await sunoSong(`https://suno.com/song/${SONG}`, fakeSuno({ body: openMp3 }).fetchImpl)).audio, `https://cdn1.suno.ai/${SONG}.mp3`, 'an open MP3 is used again if Suno allows it');
  const foreign = { ...CLIP, audio_url: 'https://evil.test/x.mp3' };
  assert.equal((await sunoSong(`https://suno.com/song/${SONG}`, fakeSuno({ body: foreign }).fetchImpl)).audio, '');
});

test('a single-line prompt is a style description, not lyrics; foreign asset links are dropped', async () => {
  const body = { ...CLIP, image_large_url: 'https://evil.test/x.jpeg', metadata: { duration: 100, prompt: 'dreamy synthwave about the sea' } };
  const song = await sunoSong(`https://suno.com/song/${SONG}`, fakeSuno({ body }).fetchImpl);
  assert.equal(song.lyrics, '');
  assert.equal(song.cover, 'https://cdn2.suno.ai/cover.jpeg', 'falls back to the normal cover');
});

test('unpublished or unknown Suno songs and outages give clear errors', async () => {
  await assert.rejects(sunoSong(`https://suno.com/song/${SONG}`, fakeSuno({ status: 404 }).fetchImpl), e => e.code === 'not-found');
  await assert.rejects(sunoSong(`https://suno.com/song/${SONG}`, fakeSuno({ body: { ...CLIP, is_public: false } }).fetchImpl), e => e.code === 'not-found');
  await assert.rejects(sunoSong('https://suno.com/s/gone', fakeSuno({ location: '/' }).fetchImpl), e => e.code === 'not-found');
  await assert.rejects(sunoSong(`https://suno.com/song/${SONG}`, fakeSuno({ status: 500 }).fetchImpl), e => e.code === 'unavailable');
  await assert.rejects(sunoSong('https://youtube.com/watch?v=x', fakeSuno().fetchImpl), e => e.code === 'invalid-argument');
});
