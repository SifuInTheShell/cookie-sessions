// Cookie Sessions login backend: Discord does the authentication, Firebase gets a session for it.
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { defineSecret, defineString } from 'firebase-functions/params';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { discordIdentity } from './discord.js';
import { mozartLink, mozartSong } from './mozart.js';
import { sunoLink, sunoSong } from './suno.js';

initializeApp();

// SETUP: set the secret with `firebase functions:secrets:set DISCORD_CLIENT_SECRET`;
// the two ids live in functions/.env (see .env.example).
const clientSecret = defineSecret('DISCORD_CLIENT_SECRET');
const clientId = defineString('DISCORD_CLIENT_ID');
const guildId = defineString('DISCORD_GUILD_ID');

// Keep this region identical to LOGIN_REGION in public/index.html. Both functions are called straight from
// the website, so Google must let every caller through (`invoker: 'public'`); each checks who is calling itself.
export const discordLogin = onCall({ region: 'europe-west1', invoker: 'public', secrets: [clientSecret], maxInstances: 5 }, async request => {
  const { code, redirectUri } = request.data || {};
  if (typeof code !== 'string' || !code || code.length > 200 || typeof redirectUri !== 'string' || !/^https?:\/\//.test(redirectUri) || redirectUri.length > 300) {
    throw new HttpsError('invalid-argument', 'This login link is incomplete. Please log in again.');
  }
  // Discord itself refuses a redirect URI that is not registered for the app, so it needs no allow-list here.
  const who = await discordIdentity({ code, redirectUri, clientId: clientId.value(), clientSecret: clientSecret.value(), guildId: guildId.value() });
  // The Firebase uid is the Discord user id; hosts are listed by that id in index.html and firestore.rules.
  const token = await getAuth().createCustomToken(who.id, { member: true, discordName: who.name });
  return { token };
});

// Cover art, audio, length and lyrics of a MozartAI or Suno song, for the spinning record on stage, the host
// player and the hosts' pre-listening. Members only, so this is no open proxy. Answers are kept for half an
// hour (the sites' file links last a few hours).
const songCache = new Map();
export const songLookup = onCall({ region: 'europe-west1', invoker: 'public', maxInstances: 5 }, async request => {
  if (request.auth?.token?.member !== true) throw new HttpsError('permission-denied', 'Please log in first.');
  const url = request.data?.url;
  if (typeof url !== 'string' || url.length > 300) throw new HttpsError('invalid-argument', 'This is not a MozartAI or Suno song link.');
  const hit = songCache.get(url);
  if (hit && hit.until > Date.now()) return hit.song;
  const song = mozartLink(url) ? await mozartSong(url) : sunoLink(url) ? await sunoSong(url)
    : (() => { throw new HttpsError('invalid-argument', 'This is not a MozartAI or Suno song link.'); })();
  if (songCache.size > 500) songCache.clear();
  songCache.set(url, { song, until: Date.now() + 30 * 60 * 1000 });
  return song;
});
