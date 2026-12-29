/* WhatsApp Wrapped — 100% browser-local .txt parser + viral 30s Canvas reel engine */
(function (global) {
  'use strict';

  const W = 1080, H = 1920, FPS = 30;
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const FONT_SANS = '"Roboto Condensed", "Arial Narrow", Impact, system-ui, -apple-system, sans-serif';
  const FONT_SERIF = 'Georgia, "Times New Roman", serif';
  const FONT_MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

  // Palette worlds (Spotify Wrapped x Swiss Editorial)
  const C = {
    obsidian: '#0a0a0c',
    pitch: '#060609',
    ink: '#101012',
    cream: '#f5f0e6',
    paper: '#f3ecde',
    acid: '#c8ff00',
    flame: '#ff3b1f',
    cobalt: '#0f3dff',
    gold: '#ffd84d',
    magenta: '#ff2e88',
    cyan: '#22f2e2',
    night: '#080c1c',
    wa: '#25d366',
  };

  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'you', 'that', 'this', 'with', 'have', 'not', 'but', 'from', 'are', 'was',
    'were', 'your', 'just', 'what', 'when', 'will', 'can', 'all', 'about', 'out', 'one', 'get', 'got',
    'like', 'now', 'too', 'its', 'how', 'she', 'him', 'his', 'her', 'our', 'they', 'them', 'then',
    'than', 'there', 'here', 'been', 'also', 'did', 'does', 'had', 'has', 'don', 'dont', 'ain', 'its',
    'http', 'https', 'www', 'com', 'media', 'omitted', 'null', 'deleted', 'message', 'edited', 'call',
    'voice', 'video', 'image', 'audio', 'sticker', 'gif', 'hai', 'hain', 'hoon', 'hun', 'tha', 'thi',
    'the', 'kya', 'kyu', 'kyun', 'kaise', 'nahi', 'nhi', 'nahin', 'haan', 'han', 'bhi', 'aur', 'par',
    'phir', 'fir', 'abhi', 'mein', 'mai', 'main', 'mera', 'meri', 'mere', 'tera', 'teri', 'tere', 'tum',
    'aap', 'kar', 'karo', 'karke', 'raha', 'rahi', 'rahe', 'gaya', 'gayi', 'gaye', 'ho', 'hua', 'hue',
    'toh', 'woh', 'yeh', 'ye', 'wo', 'koi', 'kuch', 'sab', 'bahut', 'bht', 'bohot', 'liye', 'wala',
    'wali', 'wale', 'se', 'ko', 'ka', 'ki', 'ke', 'ne', 'pe', 'hi', 'na', 'ya', 'ek', 'do', 'mat',
    'ab', 'kab', 'jab', 'tab', 'tak', 'baad', 'pehle', 'sath', 'saath', 'mujhe', 'tujhe', 'hume',
    'unhe', 'usko', 'isko', 'kisi', 'de', 'le', 'ja', 'aa', 'di', 'li', 'ki', 'thi', 'tha', 'ho',
  ]);

  const SYSTEM_PATTERNS = [
    /messages and calls are end-to-end encrypted/i,
    /created group "/i,
    /changed the subject/i,
    /changed this group's icon/i,
    /changed their phone number/i,
    /turned on disappearing messages/i,
    /turned off disappearing messages/i,
    /pinned a message/i,
    /you deleted this message/i,
    /this message was deleted/i,
    /added .+$/i,
    /\bleft$/i,
    /\bremoved .+$/i,
    /missed (voice|video) call/i,
    /security code changed/i,
  ];

  function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }
  function lerp(a, b, u) { return a + (b - a) * u; }
  function eOutExpo(u) { u = clamp01(u); return u >= 1 ? 1 : 1 - Math.pow(2, -10 * u); }
  function eOutCubic(u) { u = clamp01(u); return 1 - Math.pow(1 - u, 3); }
  function eIOQuint(u) { u = clamp01(u); return u < 0.5 ? 16 * u ** 5 : 1 - Math.pow(-2 * u + 2, 5) / 2; }
  function eOutBack(u, s = 1.7) { u = clamp01(u); return 1 + (s + 1) * Math.pow(u - 1, 3) + s * Math.pow(u - 1, 2); }

  async function hashText(text) {
    try {
      if (global.crypto && global.crypto.subtle) {
        const buf = new TextEncoder().encode(text.slice(0, 2_000_000) + '|' + text.length);
        const dig = await global.crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(dig)).map(b => b.toString(16).padStart(2, '0')).join('');
      }
    } catch (_) {}
    let h1 = 0x811c9dc5, h2 = 0x1000193;
    const step = Math.max(1, Math.floor(text.length / 50000));
    for (let i = 0; i < text.length; i += step) {
      const c = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
      h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
    }
    return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + text.length.toString(16).padStart(8, '0');
  }

  function cleanText(s) {
    return String(s || '').replace(/[\u200e\u200f\u202a-\u202e\ufeff]/g, '').replace(/\u202f/g, ' ').trim();
  }

  function shortName(s, max = 14) {
    const clean = String(s || 'Friend').replace(/^~\s*/, '').trim();
    const first = clean.split(/\s+/)[0] || clean;
    return first.length > max ? first.slice(0, max - 1) + '.' : first;
  }

  function parseDateParts(dateStr, timeStr, dmy) {
    const dm = dateStr.match(/^(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{1,4})$/);
    if (!dm) return null;
    let a = parseInt(dm[1], 10), b = parseInt(dm[2], 10), c = parseInt(dm[3], 10);
    let y, m, d;
    if (a > 1000) {
      y = a; m = b; d = c;
    } else {
      y = c < 100 ? (c >= 70 ? 1900 + c : 2000 + c) : c;
      if (dmy) { d = a; m = b; } else { m = a; d = b; }
    }
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2009 || y > 2035) return null;
    const tm = timeStr.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i);
    if (!tm) return null;
    let hh = parseInt(tm[1], 10);
    const mm = parseInt(tm[2], 10);
    const ss = parseInt(tm[3] || '0', 10);
    const ap = (tm[4] || '').toLowerCase();
    if (ap === 'pm' && hh < 12) hh += 12;
    if (ap === 'am' && hh === 12) hh = 0;
    if (hh > 23 || mm > 59) return null;
    const dt = new Date(y, m - 1, d, hh, mm, ss);
    return { dt, ts: dt.getTime(), y, m, d, hh };
  }

  function detectDMY(lines) {
    let firstGt12 = 0, secondGt12 = 0;
    const re = /^\[?(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{1,4}),?\s+\d{1,2}:\d{2}/;
    for (let i = 0; i < Math.min(lines.length, 400); i++) {
      const m = lines[i].match(re);
      if (!m) continue;
      const a = parseInt(m[1], 10), b = parseInt(m[2], 10);
      if (a > 1000) continue;
      if (a > 12) firstGt12++;
      if (b > 12) secondGt12++;
    }
    if (secondGt12 > firstGt12) return false;
    return true; // Default DD/MM (India & global standard)
  }

  function fmtHour(h) {
    if (h === 0) return '12:00 AM';
    if (h < 12) return `${h}:00 AM`;
    if (h === 12) return '12:00 PM';
    return `${h - 12}:00 PM`;
  }

  function fmtShortDay(iso) {
    if (!iso || iso.length < 10) return '';
    const m = parseInt(iso.slice(5, 7), 10);
    const d = parseInt(iso.slice(8, 10), 10);
    if (!m || !d) return '';
    return `${MONTHS[m - 1]} ${String(d).padStart(2, '0')}`;
  }

  function fmtReply(min) {
    if (!Number.isFinite(min) || min <= 0) return '—';
    if (min < 1) return '<1 min';
    if (min < 60) return `${Math.round(min)} min`;
    const hrs = Math.round((min / 60) * 10) / 10;
    return `${hrs} hr`;
  }

  function parseWhatsAppText(rawText, fileName) {
    const lines = rawText.split(/\r?\n/);
    const dmy = detectDMY(lines);

    // Match Android ("12/29/26, 1:15 PM - Name: msg") and iOS ("[29/12/26, 1:15:30 PM] Name: msg")
    const reAndroid = /^(\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?)\s*[-–]\s*([^:]+?):\s(.*)$/i;
    const reIOS = /^\[(\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?)\]\s*([^:]+?):\s(.*)$/i;

    const msgs = [];
    for (let i = 0; i < lines.length; i++) {
      const ln = cleanText(lines[i]);
      if (!ln) continue;
      const m = ln.match(reIOS) || ln.match(reAndroid);
      if (m) {
        const tStr = m[2].replace(/\./g, '').trim();
        const dp = parseDateParts(m[1], tStr, dmy);
        if (!dp) continue;
        const sender = cleanText(m[3]);
        const text = cleanText(m[4]);
        if (!sender || SYSTEM_PATTERNS.some(rx => rx.test(text))) continue;
        msgs.push({ ...dp, sender, text, day: `${dp.y}-${String(dp.m).padStart(2, '0')}-${String(dp.d).padStart(2, '0')}` });
      } else if (msgs.length > 0 && !/^\[?\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4}/.test(ln)) {
        // Multi-line continuation
        if (msgs[msgs.length - 1].text.length < 600) {
          msgs[msgs.length - 1].text += ' ' + ln;
        }
      }
    }

    if (msgs.length < 5) {
      throw new Error('Could not find enough messages. Export chat as "Without Media" (.txt) from WhatsApp.');
    }

    // Prefer the latest year if it has >= 25 messages; otherwise use full chat
    const yrCounts = {};
    for (const msg of msgs) yrCounts[msg.y] = (yrCounts[msg.y] || 0) + 1;
    const years = Object.keys(yrCounts).map(Number).sort((a, b) => b - a);
    const targetYear = years.find(y => yrCounts[y] >= 25) || years[0];
    const scoped = yrCounts[targetYear] >= 25 ? msgs.filter(m => m.y === targetYear) : msgs;
    const yearLabel = (yrCounts[targetYear] >= 25 || years.length === 1) ? String(targetYear) : 'ALL TIME';

    const senderCounts = {};
    const hourly = new Array(24).fill(0);
    const monthly = new Array(12).fill(0);
    const dayCounts = {};
    const wordCounts = {};
    const firstTexts = {};
    const replySamples = {};
    let totalWords = 0, mediaCount = 0, deletedCount = 0;
    let sorryCount = 0, laughCount = 0, goodNightCount = 0, okCount = 0, loveCount = 0;

    let prev = null;
    for (const msg of scoped) {
      senderCounts[msg.sender] = (senderCounts[msg.sender] || 0) + 1;
      hourly[msg.hh]++;
      monthly[msg.m - 1]++;
      dayCounts[msg.day] = (dayCounts[msg.day] || 0) + 1;

      const low = msg.text.toLowerCase();
      if (/^<media omitted>|(image|video|audio|sticker|gif|document) omitted/.test(low)) {
        mediaCount++;
      } else if (/this message was deleted|you deleted this message/.test(low)) {
        deletedCount++;
      } else {
        if (/\bsorry\b|\bsry\b|\bmaaf\b/.test(low)) sorryCount++;
        if (/\bhaha|\blol\b|\blmao|\brofl|\bhehe|😂|🤣/.test(low)) laughCount++;
        if (/\bgood\s*night|\bgn\b|\bsoja\b|\bsone\b/.test(low)) goodNightCount++;
        if (/\b(ok|okay|okk|hmm|hmmm)\b/.test(low)) okCount++;
        if (/\blove\b|\bmiss\b|❤️|❤|💕|😍|🥰/.test(low)) loveCount++;

        const words = low.replace(/https?:\/\/\S+/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/);
        for (const w of words) {
          if (!w) continue;
          totalWords++;
          if (w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w)) {
            wordCounts[w] = (wordCounts[w] || 0) + 1;
          }
        }
      }

      if (prev) {
        const gapMin = (msg.ts - prev.ts) / 60000;
        if (gapMin >= 360) {
          firstTexts[msg.sender] = (firstTexts[msg.sender] || 0) + 1;
        } else if (gapMin >= 0 && gapMin <= 360 && msg.sender !== prev.sender) {
          if (!replySamples[msg.sender]) replySamples[msg.sender] = [];
          if (replySamples[msg.sender].length < 4000) replySamples[msg.sender].push(gapMin);
        }
      } else {
        firstTexts[msg.sender] = (firstTexts[msg.sender] || 0) + 1;
      }
      prev = msg;
    }

    const sortedSenders = Object.entries(senderCounts).sort((a, b) => b[1] - a[1]);
    const isGroup = sortedSenders.length > 2;
    const medianOf = arr => {
      if (!arr || !arr.length) return 0;
      const s = arr.slice().sort((a, b) => a - b);
      const mid = Math.floor(s.length / 2);
      return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    };

    const topSenders = sortedSenders.slice(0, 4).map(([name, count]) => ({
      name: shortName(name, 13),
      fullName: name,
      count,
      pct: Math.round((count / scoped.length) * 100),
      firstCount: firstTexts[name] || 0,
      replyMin: medianOf(replySamples[name]),
    }));

    // Longest streak of consecutive active days
    const daysSorted = Object.keys(dayCounts).sort();
    let bestStreak = 1, curStreak = 1;
    for (let i = 1; i < daysSorted.length; i++) {
      const diff = (new Date(daysSorted[i]) - new Date(daysSorted[i - 1])) / 86400000;
      if (diff >= 0.9 && diff <= 1.1) {
        curStreak++;
        if (curStreak > bestStreak) bestStreak = curStreak;
      } else {
        curStreak = 1;
      }
    }

    // Peak day & hour
    const peakDayEntry = Object.entries(dayCounts).sort((a, b) => b[1] - a[1])[0] || ['', 0];
    let peakHour = 0;
    for (let h = 1; h < 24; h++) if (hourly[h] > hourly[peakHour]) peakHour = h;
    let peakMonthIdx = 0;
    for (let m = 1; m < 12; m++) if (monthly[m] > monthly[peakMonthIdx]) peakMonthIdx = m;

    const topWords = Object.entries(wordCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([w, c]) => ({ word: w.toUpperCase(), count: c }));

    // Viral Archetype badge
    let archetype = 'GOLDEN DUO';
    let subArch = 'certified main-character chat.';
    if (isGroup) {
      archetype = 'CHAOS SQUAD';
      subArch = 'zero sleep. maximum lore.';
    } else if (peakHour >= 23 || peakHour <= 3) {
      archetype = 'NIGHT OWLS';
      subArch = 'deep talks past midnight.';
    } else if (topSenders[0] && topSenders[0].pct >= 62) {
      archetype = 'ONE-SIDED?';
      subArch = 'somebody is carrying this chat.';
    } else if (laughCount >= scoped.length * 0.12) {
      archetype = 'COMEDY CLUB';
      subArch = 'literally zero serious convos.';
    } else if (topSenders[0] && topSenders[0].replyMin > 0 && topSenders[0].replyMin <= 3) {
      archetype = 'INSTANT REPLIERS';
      subArch = 'zero seen-zone energy.';
    }

    // Chat title
    let chatTitle = 'WhatsApp Chat';
    if (isGroup && fileName) {
      chatTitle = fileName.replace(/\.txt$/i, '').replace(/^WhatsApp Chat with\s*/i, '').replace(/[_]+/g, ' ').trim().slice(0, 26);
    } else if (topSenders.length >= 2) {
      chatTitle = `${topSenders[0].name} × ${topSenders[1].name}`;
    } else if (topSenders.length === 1) {
      chatTitle = topSenders[0].name;
    }

    const totalMsgs = scoped.length;
    const defaultPunchline = isGroup
      ? `${sortedSenders.length} legends · ${totalMsgs.toLocaleString()} texts`
      : (topSenders.length >= 2
          ? `${topSenders[0].name} carried ${topSenders[0].pct}% of the chat`
          : `${bestStreak}-day streak in ${yearLabel}`);

    return {
      mode: 'whatsapp',
      chatTitle,
      isGroup,
      memberCount: sortedSenders.length,
      stats: {
        year: yearLabel,
        home_name: chatTitle.slice(0, 24),
        date_start: daysSorted[0] || '',
        date_end: daysSorted[daysSorted.length - 1] || '',
        total_msgs: totalMsgs,
        total_words: totalWords,
        days_active: daysSorted.length,
        longest_streak: bestStreak,
        peak_day: peakDayEntry[0],
        peak_day_label: fmtShortDay(peakDayEntry[0]),
        peak_day_count: peakDayEntry[1],
        peak_hour: peakHour,
        peak_hour_label: fmtHour(peakHour),
        peak_month_label: MONTHS[peakMonthIdx],
        peak_month_count: monthly[peakMonthIdx],
        media_count: mediaCount,
        deleted_count: deletedCount,
        sorry_count: sorryCount,
        laugh_count: laughCount,
        gn_count: goodNightCount,
        ok_count: okCount,
        love_count: loveCount,
        hourly,
        monthly,
        top_senders: topSenders,
        top_words: topWords,
        archetype,
        sub_arch: subArch,
        default_punchline: defaultPunchline,
        // MapReel /api/orders compatibility fields
        total_km: totalWords,
        trips: totalMsgs,
        pct_earth: Math.min(100, Math.round((daysSorted.length / 365) * 100)),
      },
    };
  }

  async function parseWhatsAppChat(file, onStatus) {
    if (onStatus) onStatus('Reading chat locally (never uploaded)...');
    const text = await file.text();
    const fileHash = await hashText('wa:' + text);
    const parsed = parseWhatsAppText(text, file.name || 'chat.txt');
    parsed.file_hash = fileHash;
    return parsed;
  }

  function makeSampleChat() {
    const senders = ['Aarav', 'Riya'];
    const lines = [];
    const phrases = [
      'haha seriously?!', 'good night sleep well', 'sorry yaar late ho gaya',
      'kya plan hai weekend ka', 'bhai sun ek secret batau', 'ok done milte hain',
      'miss you bro', 'love this reel 😂', 'acha phir call kar', '<Media omitted>',
      'chai pe chalte hain', 'nahi bhai kal subah', 'lmao dead 😂😂',
    ];
    let seed = 2026;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const monthWeights = [40, 22, 35, 28, 46, 52, 68, 55, 60, 74, 82, 95];
    for (let m = 0; m < 12; m++) {
      const cnt = monthWeights[m] * 3;
      for (let i = 0; i < cnt; i++) {
        const d = 1 + Math.floor(rnd() * 27);
        const hRoll = rnd();
        const h = hRoll < 0.34 ? 1 : (hRoll < 0.56 ? 23 : (hRoll < 0.72 ? 22 : Math.floor(rnd() * 24)));
        const mm = Math.floor(rnd() * 60);
        const s = rnd() < 0.58 ? senders[0] : senders[1];
        const msg = phrases[Math.floor(rnd() * phrases.length)];
        const dd = String(d).padStart(2, '0'), mo = String(m + 1).padStart(2, '0');
        const hh = String(h).padStart(2, '0'), mn = String(mm).padStart(2, '0');
        lines.push(`${dd}/${mo}/2026, ${hh}:${mn} - ${s}: ${msg}`);
      }
    }
    const parsed = parseWhatsAppText(lines.join('\n'), 'Demo_Chat.txt');
    parsed.file_hash = 'demo_whatsapp_2026_sample_hash_v1';
    parsed.isDemo = true;
    return parsed;
  }

  // Synthesize crisp 128 BPM Wrapped beat inside Web Audio API (no server files!)
  async function buildWrappedAudio(duration, style) {
    if (style === 'none') return null;
    const AC = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    if (!AC) return null;
    const sr = 44100;
    const n = Math.floor(sr * duration);
    const ctx = new AC(2, n, sr);

    const bpm = style === 'chill' ? 104 : 128;
    const beat = 60 / bpm;
    const chords = [
      [174.61, 207.65, 261.63, 311.13], // Fm7
      [138.59, 174.61, 207.65, 261.63], // DbMaj7
      [155.56, 196.00, 233.08, 261.63], // Eb6
      [130.81, 155.56, 196.00, 233.08], // Cm7
    ];
    const barLen = beat * 4;
    const totalBars = Math.ceil(duration / barLen);

    // Master gentle compressor/gain
    const master = ctx.createGain();
    master.gain.value = 0.65;
    master.connect(ctx.destination);

    // Pre-generate short noise buffer for claps/hats/whooshes
    const nzBuf = ctx.createBuffer(1, sr, sr);
    const nd = nzBuf.getChannelData(0);
    for (let i = 0; i < sr; i++) nd[i] = Math.random() * 2 - 1;

    for (let b = 0; b < totalBars; b++) {
      const tb = b * barLen;
      const ch = chords[b % chords.length];
      // Warm pad
      ch.forEach(freq => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = style === 'chill' ? 'sine' : 'triangle';
        osc.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, tb);
        g.gain.exponentialRampToValueAtTime(style === 'chill' ? 0.055 : 0.045, tb + 0.08);
        g.gain.exponentialRampToValueAtTime(0.0001, Math.min(duration, tb + barLen));
        osc.connect(g); g.connect(master);
        osc.start(tb); osc.stop(Math.min(duration, tb + barLen + 0.02));
      });
      // Kick + hat pattern
      for (let k = 0; k < 4; k++) {
        const tk = tb + k * beat;
        if (tk >= duration) break;
        if (style !== 'chill' || k === 0 || k === 2) {
          const ko = ctx.createOscillator();
          const kg = ctx.createGain();
          ko.type = 'sine';
          ko.frequency.setValueAtTime(145, tk);
          ko.frequency.exponentialRampToValueAtTime(42, tk + 0.14);
          kg.gain.setValueAtTime(style === 'chill' ? 0.35 : 0.48, tk);
          kg.gain.exponentialRampToValueAtTime(0.001, tk + 0.24);
          ko.connect(kg); kg.connect(master);
          ko.start(tk); ko.stop(tk + 0.26);
        }
        // Clap on 2 & 4
        if (k === 1 || k === 3) {
          const ns = ctx.createBufferSource();
          ns.buffer = nzBuf;
          const hp = ctx.createBiquadFilter();
          hp.type = 'bandpass'; hp.frequency.value = 1800; hp.Q.value = 1.2;
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.18, tk);
          ng.gain.exponentialRampToValueAtTime(0.001, tk + 0.12);
          ns.connect(hp); hp.connect(ng); ng.connect(master);
          ns.start(tk); ns.stop(tk + 0.14);
        }
        // Crisp 8th hats
        for (let s = 0; s < 2; s++) {
          const th = tk + s * (beat / 2);
          if (th >= duration) break;
          const ns = ctx.createBufferSource();
          ns.buffer = nzBuf;
          const hp = ctx.createBiquadFilter();
          hp.type = 'highpass'; hp.frequency.value = 6500;
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(s === 1 ? 0.08 : 0.035, th);
          ng.gain.exponentialRampToValueAtTime(0.001, th + 0.045);
          ns.connect(hp); hp.connect(ng); ng.connect(master);
          ns.start(th); ns.stop(th + 0.05);
        }
      }
    }

    // Scene transition booms
    const seg = duration / 6;
    for (let s = 1; s < 6; s++) {
      const tc = s * seg;
      const bo = ctx.createOscillator();
      const bg = ctx.createGain();
      bo.frequency.setValueAtTime(115, tc);
      bo.frequency.exponentialRampToValueAtTime(34, tc + 0.45);
      bg.gain.setValueAtTime(0.45, tc);
      bg.gain.exponentialRampToValueAtTime(0.001, tc + 0.55);
      bo.connect(bg); bg.connect(master);
      bo.start(tc); bo.stop(tc + 0.58);
    }

    try {
      return await ctx.startRendering();
    } catch (_) {
      return null;
    }
  }

  function rrect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function shadowBox(ctx, x, y, w, h, r, fill, stroke, lw = 5, sx = 10, sy = 12, shCol = 'rgba(0,0,0,0.88)') {
    if (sx || sy) {
      rrect(ctx, x + sx, y + sy, w, h, r);
      ctx.fillStyle = shCol;
      ctx.fill();
    }
    rrect(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke && lw > 0) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }

  function drawStarburst(ctx, cx, cy, rOut, rIn, pts, fill, stroke, lw, angle) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.beginPath();
    for (let i = 0; i < pts * 2; i++) {
      const r = i % 2 === 0 ? rOut : rIn;
      const a = (i * Math.PI) / pts;
      if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 3; ctx.stroke(); }
    ctx.restore();
  }

  function drawMarquee(ctx, y, h, bg, fg, text, speed, t, size = 32) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, y, W, h);
    ctx.fillStyle = C.ink;
    ctx.fillRect(0, y, W, 4);
    ctx.fillRect(0, y + h - 4, W, 4);
    ctx.font = `900 ${size}px ${FONT_SANS}`;
    const step = ctx.measureText(text).width + 44;
    let x = -((t * speed) % step) - step;
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    while (x < W + step) {
      ctx.fillText(text, x, y + h / 2 + 2);
      x += step;
    }
  }

  function drawRegMarks(ctx, col, label, t) {
    const m = 44, ln = 34;
    ctx.strokeStyle = col; ctx.lineWidth = 3;
    [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]].forEach(([x, y, sx, sy]) => {
      ctx.beginPath(); ctx.moveTo(x + sx * ln, y); ctx.lineTo(x, y); ctx.lineTo(x, y + sy * ln); ctx.stroke();
    });
    if (Math.floor(t * 2) % 2 === 0) {
      ctx.fillStyle = col === C.flame ? C.acid : C.flame;
      ctx.beginPath(); ctx.arc(64, 102, 8, 0, Math.PI * 2); ctx.fill();
    }
    ctx.font = `700 22px ${FONT_MONO}`;
    ctx.fillStyle = col; ctx.textBaseline = 'middle';
    ctx.textAlign = 'left'; ctx.fillText(label, 84, 103);
    ctx.textAlign = 'right'; ctx.fillText('WHATSAPP WRAPPED', W - 58, 103);
  }

  function drawDotGrid(ctx, alpha = 0.1) {
    ctx.fillStyle = `rgba(255,255,255,${alpha})`;
    for (let x = 54; x < W; x += 72) {
      for (let y = 72; y < H; y += 72) {
        ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  class WhatsAppReelEngine {
    constructor(canvas, parsed, opts) {
      this.canvas = canvas;
      this.canvas.width = W;
      this.canvas.height = H;
      this.ctx = canvas.getContext('2d');
      this.parsed = parsed;
      this.st = parsed.stats;
      this.dur = Number((opts && opts.duration) || 30);
      this.music = (opts && opts.music) || 'wrapped_beat';
      this.punchline = (opts && opts.punchline) || this.st.default_punchline || '';
      this.totalF = Math.round(this.dur * FPS);
      this.sceneDur = this.dur / 6;
      this.audioBuf = null;
      this.rafId = null;

      // Scratch canvases for crisp 60fps geometric transitions
      this.off = document.createElement('canvas');
      this.off.width = W; this.off.height = H;
      this.octx = this.off.getContext('2d');
      this.off2 = document.createElement('canvas');
      this.off2.width = W; this.off2.height = H;
      this.octx2 = this.off2.getContext('2d');
    }

    async prepare(onStatus) {
      if (onStatus) onStatus('Synthesizing 128 BPM soundtrack...');
      this.audioBuf = await buildWrappedAudio(this.dur, this.music);
      if (onStatus) onStatus('Ready!');
    }

    beatEnv(t) {
      const beat = this.music === 'chill' ? 60 / 104 : 60 / 128;
      const ph = (t % beat) / beat;
      return Math.exp(-ph * 5.6);
    }

    _drawScene(ctx, idx, lt, t) {
      const st = this.st;
      const be = this.beatEnv(t);
      const sd = this.sceneDur;
      const u = clamp01(lt / sd);

      ctx.save();
      if (idx === 0) {
        // S1: HOOK — Obsidian + Acid Lime + Flame
        const g = ctx.createRadialGradient(W * 0.3, H * 0.25, 40, W * 0.5, H * 0.5, 1100);
        g.addColorStop(0, '#2a3d00'); g.addColorStop(0.55, '#130b08'); g.addColorStop(1, C.obsidian);
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        drawDotGrid(ctx, 0.11);

        drawMarquee(ctx, 168, 56, C.acid, C.ink, '100% LOCAL  *  ZERO UPLOAD  *  WHATSAPP 2026  *  NO CAP  *', 175, t, 30);

        const sbS = eOutBack(clamp01(lt / 0.55), 1.8) * (1 + 0.05 * be);
        drawStarburst(ctx, W / 2, 790, 355 * sbS, 245 * sbS, 16, 'rgba(200,255,0,0.14)', 'rgba(200,255,0,0.78)', 4, t * 0.45);

        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.globalAlpha = eOutCubic(lt / 0.35);
        ctx.font = `900 72px ${FONT_SANS}`; ctx.fillStyle = C.cream;
        ctx.fillText('OUR', W / 2, 468);

        // Giant tilted 2026
        const ys = 1 + (1 - eOutBack(clamp01((lt - 0.12) / 0.45), 2.0)) * 0.5 + 0.025 * be;
        ctx.save();
        ctx.translate(W / 2, 775); ctx.rotate((-3 + Math.sin(t * 1.4) * 1.2) * Math.PI / 180); ctx.scale(ys, ys);
        ctx.font = `900 320px ${FONT_SANS}`; ctx.textBaseline = 'middle';
        ctx.fillStyle = C.flame; ctx.fillText(st.year === 'ALL TIME' ? 'CHAT' : st.year, 12, 12);
        ctx.fillStyle = C.acid; ctx.fillText(st.year === 'ALL TIME' ? 'CHAT' : st.year, 0, 0);
        ctx.restore();

        ctx.globalAlpha = eOutCubic(clamp01((lt - 0.38) / 0.4));
        ctx.font = `italic 700 100px ${FONT_SERIF}`; ctx.fillStyle = C.cream;
        ctx.fillText('chat wrapped.', W / 2, 955);

        // Chat Title Card
        const cu = eOutBack(clamp01((lt - 0.65) / 0.45), 1.6);
        const cy = 1175 + (1 - cu) * 80;
        ctx.globalAlpha = 1;
        shadowBox(ctx, 96, cy, W - 192, 152, 26, C.flame, C.ink, 5, 10, 11);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `900 58px ${FONT_SANS}`; ctx.fillStyle = C.cream;
        ctx.fillText(this.parsed.chatTitle.toUpperCase(), W / 2, cy + 56);
        ctx.font = `700 26px ${FONT_MONO}`; ctx.fillStyle = C.ink;
        ctx.fillText(`${st.total_msgs.toLocaleString()} MESSAGES  ·  ${st.days_active} ACTIVE DAYS`, W / 2, cy + 114);

        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.font = `700 26px ${FONT_MONO}`; ctx.fillStyle = 'rgba(220,224,230,0.85)';
        ctx.fillText('PRIVATE · PROCESSED IN YOUR BROWSER', W / 2, 1435);
        drawRegMarks(ctx, C.cream, 'CHAT ARCHIVE', t);
      } else if (idx === 1) {
        // S2: WHO CARRIES THE CHAT? — Flame Red + Cream + Ink
        ctx.fillStyle = C.flame; ctx.fillRect(0, 0, W, H);
        const off = (t * 95) % 160;
        ctx.fillStyle = '#e52c12';
        for (let i = -8; i < 16; i++) {
          const x0 = i * 160 + off;
          ctx.beginPath(); ctx.moveTo(x0, 0); ctx.lineTo(x0 + 70, 0); ctx.lineTo(x0 - 480, H); ctx.lineTo(x0 - 550, H); ctx.closePath(); ctx.fill();
        }
        ctx.fillStyle = C.ink; ctx.fillRect(0, 150, W, 88);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `900 42px ${FONT_SANS}`; ctx.fillStyle = C.acid;
        ctx.fillText(this.parsed.isGroup ? 'WHO YAPPED THE MOST?' : 'WHO CARRIED THIS CHAT?', W / 2, 195);

        const cu = eOutExpo(clamp01(lt / 1.0));
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = `900 185px ${FONT_SANS}`; ctx.fillStyle = C.ink;
        ctx.fillText(Math.round(st.total_msgs * cu).toLocaleString(), 68, 285);
        ctx.font = `italic 700 62px ${FONT_SERIF}`; ctx.fillStyle = C.cream;
        ctx.fillText('total messages sent.', 72, 470);

        const tops = st.top_senders.slice(0, this.parsed.isGroup ? 4 : 2);
        const maxC = Math.max(1, tops[0] ? tops[0].count : 1);
        tops.forEach((s, i) => {
          const bu = eOutExpo(clamp01((lt - 0.28 - i * 0.22) / 0.75));
          const cardH = this.parsed.isGroup ? 172 : 265;
          const y0 = 600 + i * (cardH + 34);
          const bg = i === 0 ? C.acid : (i === 1 ? C.cream : C.ink);
          const fg = i < 2 ? C.ink : C.cream;
          shadowBox(ctx, 68, y0, W - 136, cardH, 26, bg, C.ink, 5, 11, 12);
          ctx.textAlign = 'left'; ctx.textBaseline = 'top';
          ctx.font = `900 ${this.parsed.isGroup ? 54 : 68}px ${FONT_SANS}`; ctx.fillStyle = fg;
          ctx.fillText(`${i + 1}. ${s.name.toUpperCase()}`, 104, y0 + 24);
          ctx.textAlign = 'right';
          ctx.font = `900 ${this.parsed.isGroup ? 64 : 92}px ${FONT_SANS}`;
          ctx.fillText(`${Math.round(s.pct * bu)}%`, W - 104, y0 + (this.parsed.isGroup ? 18 : 22));
          // Bar
          const bw = W - 208;
          const by = y0 + cardH - 54;
          rrect(ctx, 104, by, bw, 28, 14);
          ctx.fillStyle = i < 2 ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.18)'; ctx.fill();
          rrect(ctx, 104, by, Math.max(24, bw * (s.count / maxC) * bu), 28, 14);
          ctx.fillStyle = i === 0 ? C.ink : (i === 1 ? C.cobalt : C.acid); ctx.fill();

          if (!this.parsed.isGroup) {
            ctx.textAlign = 'left';
            ctx.font = `700 28px ${FONT_MONO}`; ctx.fillStyle = fg;
            ctx.fillText(`${s.count.toLocaleString()} texts  ·  first msg: ${s.firstCount}x  ·  reply: ${fmtReply(s.replyMin)}`, 104, y0 + 128);
          }
        });

        drawMarquee(ctx, 1510, 62, C.ink, C.cream, `${st.total_words.toLocaleString()} WORDS  *  ${st.longest_streak} DAY STREAK  *  PEAK ${st.peak_day_count} IN ONE DAY  *`, 190, t, 32);
        drawRegMarks(ctx, C.ink, 'CHAT DUEL', t);
      } else if (idx === 2) {
        // S3: 24-HOUR RADIAL CLOCK — Midnight + Magenta + Acid
        const g = ctx.createRadialGradient(W * 0.3, H * 0.25, 40, W * 0.5, H * 0.6, 1100);
        g.addColorStop(0, '#441038'); g.addColorStop(0.55, '#0d1536'); g.addColorStop(1, C.night);
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.font = `700 28px ${FONT_MONO}`; ctx.fillStyle = C.magenta;
        ctx.fillText('PEAK CHAT HOUR', W / 2, 165);
        ctx.font = `900 185px ${FONT_SANS}`; ctx.fillStyle = C.acid;
        ctx.fillText(st.peak_hour_label, W / 2, 210);
        ctx.font = `italic 700 48px ${FONT_SERIF}`; ctx.fillStyle = C.cream;
        ctx.fillText('when the real tea drops.', W / 2, 412);

        const cx = W / 2, cy = 945, rIn = 175, rMax = 195;
        const mx = Math.max(1, ...st.hourly);
        ctx.strokeStyle = 'rgba(255,255,255,0.16)'; ctx.lineWidth = 2;
        [175, 240, 305, 370].forEach(rr => { ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.stroke(); });

        const sw = eOutExpo(clamp01((lt - 0.15) / 1.4));
        for (let h = 0; h < 24; h++) {
          const ang = (-90 + h * 15) * Math.PI / 180;
          const rev = clamp01((sw * 24 - h) / 2.2);
          const vn = st.hourly[h] / mx;
          const isPk = h === st.peak_hour;
          const col = isPk ? C.acid : (vn > 0.65 ? C.magenta : (vn > 0.3 ? C.cyan : '#5d6b99'));
          const rEnd = rIn + (18 + vn * rMax) * rev * (1 + (isPk ? 0.05 * be : 0));
          ctx.strokeStyle = col; ctx.lineWidth = isPk ? 22 : 14; ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * rIn, cy + Math.sin(ang) * rIn);
          ctx.lineTo(cx + Math.cos(ang) * rEnd, cy + Math.sin(ang) * rEnd);
          ctx.stroke();

          if ([0, 6, 12, 18].includes(h) || isPk) {
            const rl = rIn + rMax + 58;
            ctx.font = isPk ? `900 30px ${FONT_SANS}` : `700 22px ${FONT_MONO}`;
            ctx.fillStyle = isPk ? C.acid : '#c3cde1';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            const lbl = isPk ? fmtHour(h).replace(':00 ', '') : (h === 0 ? '12A' : (h === 6 ? '6A' : (h === 12 ? '12P' : '6P')));
            ctx.fillText(lbl, cx + Math.cos(ang) * rl, cy + Math.sin(ang) * rl);
          }
        }
        ctx.beginPath(); ctx.arc(cx, cy, 90, 0, Math.PI * 2);
        ctx.fillStyle = C.pitch; ctx.fill(); ctx.strokeStyle = C.acid; ctx.lineWidth = 5; ctx.stroke();
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `900 66px ${FONT_SANS}`; ctx.fillStyle = C.acid;
        ctx.fillText(String(st.hourly[st.peak_hour]), cx, cy - 12);
        ctx.font = `700 20px ${FONT_MONO}`; ctx.fillStyle = C.cream;
        ctx.fillText('TEXTS', cx, cy + 38);

        shadowBox(ctx, 88, 1390, W - 176, 152, 26, C.magenta, C.ink, 5, 10, 10);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `900 58px ${FONT_SANS}`; ctx.fillStyle = C.cream;
        ctx.fillText(st.peak_hour >= 22 || st.peak_hour <= 4 ? 'CERTIFIED NIGHT OWLS' : 'PEAK DAYTIME YAPPERS', W / 2, 1446);
        ctx.font = `700 24px ${FONT_MONO}`; ctx.fillStyle = C.ink;
        ctx.fillText(`BUSIEST DAY: ${st.peak_day_label} (${st.peak_day_count.toLocaleString()} MESSAGES)`, W / 2, 1502);
        drawRegMarks(ctx, C.cream, 'CLOCK LOG', t);
      } else if (idx === 3) {
        // S4: THERMAL CHAT RECEIPT — Warm Paper + Ink + Flame
        ctx.fillStyle = '#16161a'; ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = '#25252d'; ctx.lineWidth = 2;
        for (let k = -8; k < 24; k++) {
          ctx.beginPath(); ctx.moveTo(k * 90, 0); ctx.lineTo(k * 90 - 400, H); ctx.stroke();
        }
        const slide = eOutCubic(clamp01(lt / 0.45));
        const rx = 104, rw = W - 208, ry = 175 - (1 - slide) * 380, rh = 1410;
        ctx.fillStyle = 'rgba(0,0,0,0.68)'; ctx.fillRect(rx + 18, ry + 20, rw, rh);

        // Torn top & bottom paper polygon
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        for (let x = rx; x < rx + rw; x += 26) { ctx.lineTo(x + 13, ry - 14); ctx.lineTo(Math.min(rx + rw, x + 26), ry); }
        ctx.lineTo(rx + rw, ry + rh);
        for (let x = rx + rw; x > rx; x -= 26) { ctx.lineTo(x - 13, ry + rh + 14); ctx.lineTo(Math.max(rx, x - 26), ry + rh); }
        ctx.closePath(); ctx.fillStyle = C.paper; ctx.fill();

        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.font = `900 66px ${FONT_SANS}`; ctx.fillStyle = C.ink;
        ctx.fillText('CHAT RECEIPT // ' + st.year, W / 2, ry + 42);
        ctx.font = `700 24px ${FONT_MONO}`; ctx.fillStyle = '#504c44';
        ctx.fillText(this.parsed.chatTitle.toUpperCase(), W / 2, ry + 118);
        ctx.strokeStyle = C.ink; ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(rx + 48, ry + 165); ctx.lineTo(rx + rw - 48, ry + 165); ctx.stroke();

        const rows = [
          ['TOTAL MESSAGES', st.total_msgs.toLocaleString()],
          ['TOTAL WORDS', st.total_words.toLocaleString()],
          ['ACTIVE DAYS', `${st.days_active}`],
          ['LONGEST STREAK', `${st.longest_streak} DAYS`],
          ['MEDIA SHARED', st.media_count.toLocaleString()],
          ['"SORRY" COUNT', st.sorry_count.toLocaleString()],
          ['LAUGHS / HAHA', st.laugh_count.toLocaleString()],
          ['GOOD NIGHTS', st.gn_count.toLocaleString()],
          ['"OK / HMM"', st.ok_count.toLocaleString()],
          ['DELETED MSGS', st.deleted_count.toLocaleString()],
        ];
        rows.forEach(([lbl, val], i) => {
          const rt = 0.25 + i * 0.22;
          if (lt < rt) return;
          const au = eOutCubic(clamp01((lt - rt) / 0.16));
          const y = ry + 206 + i * 74 + (1 - au) * 14;
          ctx.textAlign = 'left'; ctx.textBaseline = 'top';
          ctx.font = `700 29px ${FONT_MONO}`; ctx.fillStyle = C.ink;
          ctx.fillText(lbl, rx + 52, y);
          ctx.textAlign = 'right';
          ctx.font = `900 36px ${FONT_SANS}`; ctx.fillStyle = i < 2 ? C.flame : C.ink;
          ctx.fillText(val, rx + rw - 52, y - 4);
          if (i < rows.length - 1) {
            ctx.strokeStyle = '#c4bdaf'; ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(rx + 52, y + 52); ctx.lineTo(rx + rw - 52, y + 52); ctx.stroke();
          }
        });

        if (lt > 2.45) {
          ctx.strokeStyle = C.ink; ctx.lineWidth = 5;
          ctx.beginPath(); ctx.moveTo(rx + 48, ry + 960); ctx.lineTo(rx + rw - 48, ry + 960); ctx.stroke();
          ctx.textAlign = 'left'; ctx.font = `900 44px ${FONT_SANS}`; ctx.fillStyle = C.ink;
          ctx.fillText('VIBE CHECK', rx + 52, ry + 995);
          ctx.textAlign = 'right'; ctx.fillStyle = C.flame;
          ctx.fillText('UNFILTERED', rx + rw - 52, ry + 995);
        }

        // Barcode
        let bx = (W - 580) / 2;
        ctx.fillStyle = C.ink;
        for (let k = 0; k < 66; k++) {
          const bw = ((k * 7 + 3) % 4) * 2 + 2;
          ctx.fillRect(bx, ry + rh - 140, bw, 68);
          bx += bw + ((k * 5) % 4) + 2;
          if (bx > (W + 580) / 2) break;
        }
        ctx.textAlign = 'center'; ctx.font = `700 22px ${FONT_MONO}`; ctx.fillStyle = '#504c44';
        ctx.fillText('CERTIFIED REAL EXPORT RECEIPT', W / 2, ry + rh - 52);

        // Red rubber stamp cleanly placed above barcode
        if (lt >= 2.85) {
          const su = clamp01((lt - 2.85) / 0.18);
          const sc = (1 + (1 - eOutBack(su, 2.2)) * 1.1) * 0.88;
          ctx.save(); ctx.translate(W / 2, ry + 1145); ctx.rotate(-0.18); ctx.scale(sc, sc);
          rrect(ctx, -230, -68, 460, 136, 18);
          ctx.strokeStyle = C.flame; ctx.lineWidth = 10; ctx.stroke();
          rrect(ctx, -214, -52, 428, 104, 12);
          ctx.lineWidth = 4; ctx.stroke();
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.font = `900 84px ${FONT_SANS}`; ctx.fillStyle = C.flame;
          ctx.fillText(st.total_msgs >= 5000 ? 'UNHINGED' : 'ICONIC', 0, 4);
          ctx.restore();
        }
        drawRegMarks(ctx, C.cream, 'THERMAL LOG', t);
      } else if (idx === 4) {
        // S5: 2026 WAVE & TOP WORDS — Cobalt + Acid + Gold
        ctx.fillStyle = C.cobalt; ctx.fillRect(0, 0, W, H);
        drawDotGrid(ctx, 0.15);

        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = `700 28px ${FONT_MONO}`; ctx.fillStyle = C.acid;
        ctx.fillText(`MONTHLY PULSE // ${st.year}`, 70, 172);
        ctx.font = `900 132px ${FONT_SANS}`; ctx.fillStyle = C.cream;
        ctx.fillText('PEAK MONTH', 68, 214);
        ctx.font = `italic 700 68px ${FONT_SERIF}`; ctx.fillStyle = C.gold;
        ctx.fillText(`${st.peak_month_label} (${st.peak_month_count.toLocaleString()} texts)`, 70, 355);

        shadowBox(ctx, 68, 495, W - 136, 690, 30, C.obsidian, C.cream, 4, 14, 14);
        const px0 = 112, py0 = 565, pw = W - 224, ph = 510;
        ctx.strokeStyle = 'rgba(255,255,255,0.13)'; ctx.lineWidth = 2;
        for (let g = 0; g < 5; g++) {
          const gy = py0 + (g * ph) / 4;
          ctx.beginPath(); ctx.moveTo(px0, gy); ctx.lineTo(px0 + pw, gy); ctx.stroke();
        }
        const mMax = Math.max(1, ...st.monthly);
        const bw = pw / 12;
        for (let m = 0; m < 12; m++) {
          const bu = eOutBack(clamp01((lt - 0.18 - m * 0.08) / 0.45), 1.3);
          const bh = Math.max(4, (st.monthly[m] / mMax) * (ph * 0.88) * bu);
          const x = px0 + bw * m + 10;
          const isPk = st.monthly[m] === mMax && mMax > 0;
          rrect(ctx, x, py0 + ph - bh, bw - 20, bh, 8);
          ctx.fillStyle = isPk ? C.acid : (st.monthly[m] > mMax * 0.6 ? C.flame : C.cyan);
          ctx.fill();
          ctx.textAlign = 'center'; ctx.textBaseline = 'top';
          ctx.font = `700 22px ${FONT_MONO}`; ctx.fillStyle = isPk ? C.acid : '#b5bed0';
          ctx.fillText(MONTHS[m], px0 + bw * (m + 0.5), py0 + ph + 18);
        }

        // Top Words pills
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = `700 28px ${FONT_MONO}`; ctx.fillStyle = C.cream;
        ctx.fillText('MOST USED WORDS', 70, 1240);
        const words = st.top_words.length ? st.top_words : [{ word: 'CHAT', count: st.total_msgs }];
        let wx = 70, wy = 1295;
        words.slice(0, 5).forEach((wd, i) => {
          const txt = `${wd.word} (${wd.count})`;
          ctx.font = `900 38px ${FONT_SANS}`;
          const tw = ctx.measureText(txt).width + 52;
          if (wx + tw > W - 68) { wx = 70; wy += 98; }
          const bg = i === 0 ? C.acid : (i === 1 ? C.gold : (i === 2 ? C.flame : C.cream));
          const fg = i === 2 ? C.cream : C.ink;
          shadowBox(ctx, wx, wy, tw, 76, 38, bg, C.ink, 4, 6, 7);
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.fillStyle = fg; ctx.fillText(txt, wx + 26, wy + 40);
          wx += tw + 18;
        });
        drawRegMarks(ctx, C.cream, 'MONTHLY WAVE', t);
      } else {
        // S6: COLLECTOR CARD FINALE — Obsidian + Acid + Flame
        const g = ctx.createRadialGradient(W * 0.25, H * 0.2, 40, W * 0.5, H * 0.6, 1100);
        g.addColorStop(0, '#334800'); g.addColorStop(0.55, '#2b081b'); g.addColorStop(1, C.pitch);
        ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
        drawDotGrid(ctx, 0.11);

        drawStarburst(ctx, W - 95, 290, 170, 115, 14, 'rgba(200,255,0,0.18)', 'rgba(200,255,0,0.85)', 3, t * 0.55);

        const cu = eOutBack(clamp01(lt / 0.52), 1.45);
        ctx.save();
        ctx.translate(W / 2, 900);
        ctx.rotate(Math.sin(t * 1.1) * 0.022);
        ctx.scale(cu * (1 + 0.015 * be), cu * (1 + 0.015 * be));

        const cw = 916, ch = 1230, x0 = -cw / 2, y0 = -ch / 2;
        rrect(ctx, x0 + 18, y0 + 20, cw, ch, 40); ctx.fillStyle = C.acid; ctx.fill();
        rrect(ctx, x0, y0, cw, ch, 40); ctx.fillStyle = C.obsidian; ctx.fill(); ctx.strokeStyle = C.cream; ctx.lineWidth = 6; ctx.stroke();

        // Top red bar
        rrect(ctx, x0, y0, cw, 108, 38); ctx.fillStyle = C.flame; ctx.fill();
        ctx.fillRect(x0 + 3, y0 + 68, cw - 6, 40);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `700 28px ${FONT_MONO}`; ctx.fillStyle = C.cream;
        ctx.fillText(`WHATSAPP WRAPPED // ${st.year}`, 0, y0 + 54);

        ctx.font = `900 54px ${FONT_SANS}`; ctx.fillStyle = C.cream;
        ctx.fillText(this.parsed.chatTitle.toUpperCase(), 0, y0 + 195);
        ctx.font = `900 100px ${FONT_SANS}`; ctx.fillStyle = C.acid;
        ctx.fillText(st.archetype, 0, y0 + 325);
        ctx.font = `italic 700 52px ${FONT_SERIF}`; ctx.fillStyle = C.cream;
        ctx.fillText(st.sub_arch, 0, y0 + 425);

        const tiles = [
          [st.total_msgs.toLocaleString(), 'MESSAGES', C.acid, C.ink],
          [st.total_words.toLocaleString(), 'WORDS', C.cyan, C.ink],
          [st.peak_hour_label, 'PEAK HOUR', C.magenta, C.cream],
          [`${st.longest_streak} DAYS`, 'STREAK', C.gold, C.ink],
        ];
        tiles.forEach(([val, lbl, bg, fg], i) => {
          const col = i % 2, row = Math.floor(i / 2);
          const tx = x0 + 48 + col * 424, ty = y0 + 528 + row * 214;
          shadowBox(ctx, tx, ty, 396, 184, 24, bg, C.ink, 4, 7, 8, 'rgba(0,0,0,0.9)');
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.font = `900 72px ${FONT_SANS}`; ctx.fillStyle = fg;
          ctx.fillText(val, tx + 198, ty + 76);
          ctx.font = `700 24px ${FONT_MONO}`; ctx.fillText(lbl, tx + 198, ty + 142);
        });

        // Bottom punchline pill inside card
        ctx.font = `800 32px ${FONT_SANS}`;
        const pw = Math.min(cw - 80, ctx.measureText(this.punchline).width + 72);
        shadowBox(ctx, -pw / 2, y0 + 1004, pw, 72, 36, C.cream, C.ink, 4, 0, 0);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = C.ink;
        ctx.fillText(this.punchline, 0, y0 + 1041);

        ctx.font = `700 24px ${FONT_MONO}`; ctx.fillStyle = C.acid;
        ctx.fillText('SHARE THIS WITH YOUR #1 CHAT', 0, y0 + 1144);
        ctx.restore();

        drawRegMarks(ctx, C.cream, 'FIN // 2026', t);
      }
      ctx.restore();
    }

    _drawWatermark(ctx) {
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.rotate(-0.42);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `900 74px ${FONT_SANS}`;
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.fillText('PREVIEW ONLY · UNLOCK HD', 0, -240);
      ctx.fillText('MAPREEL STUDIO · ₹49', 0, 0);
      ctx.fillText('PREVIEW ONLY · UNLOCK HD', 0, 240);
      ctx.restore();
    }

    renderFrame(fi, watermark = false) {
      const t = fi / FPS;
      const sIdx = Math.min(5, Math.floor(t / this.sceneDur));
      const lt = t - sIdx * this.sceneDur;
      const ctx = this.ctx;

      // Fast 0.28s geometric wipe transitions (zero allocations per frame!)
      const trD = 0.28;
      if (sIdx > 0 && lt < trD) {
        const prevLt = this.sceneDur - (trD - lt);
        this._drawScene(this.octx, sIdx - 1, prevLt, t);
        this._drawScene(this.octx2, sIdx, lt, t);
        const e = eIOQuint(lt / trD);
        ctx.drawImage(this.off, 0, 0);
        ctx.save();
        if (sIdx % 3 === 0) {
          const xc = -360 + (W + 720) * e;
          ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(xc + 200, 0); ctx.lineTo(xc - 200, H); ctx.lineTo(0, H); ctx.closePath(); ctx.clip();
          ctx.drawImage(this.off2, 0, 0);
          ctx.restore();
          ctx.strokeStyle = C.acid; ctx.lineWidth = 18;
          ctx.beginPath(); ctx.moveTo(xc + 200, 0); ctx.lineTo(xc - 200, H); ctx.stroke();
        } else if (sIdx % 3 === 1) {
          const r = Math.hypot(W, H) * 0.62 * e;
          ctx.beginPath(); ctx.arc(W / 2, H / 2, r, 0, Math.PI * 2); ctx.clip();
          ctx.drawImage(this.off2, 0, 0);
          ctx.restore();
          ctx.strokeStyle = C.flame; ctx.lineWidth = 14;
          ctx.beginPath(); ctx.arc(W / 2, H / 2, r, 0, Math.PI * 2); ctx.stroke();
        } else {
          const bands = 6, bh = H / bands;
          ctx.beginPath();
          for (let b = 0; b < bands; b++) {
            const cur = bh * clamp01(e * 1.25 - b * 0.05);
            if (cur > 0) ctx.rect(0, b * bh, W, cur);
          }
          ctx.clip();
          ctx.drawImage(this.off2, 0, 0);
          ctx.restore();
        }
      } else {
        this._drawScene(ctx, sIdx, lt, t);
      }

      if (watermark) this._drawWatermark(ctx);
    }

    startPreviewLoop() {
      this.stopPreview();
      const t0 = performance.now();
      const step = () => {
        const elapsed = Math.max(0, (performance.now() - t0) / 1000) % this.dur;
        this.renderFrame(Math.min(this.totalF - 1, Math.floor(elapsed * FPS)), true);
        this.rafId = requestAnimationFrame(step);
      };
      this.rafId = requestAnimationFrame(step);
    }

    stopPreview() {
      if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
    }

    async exportCleanVideo(onProgress) {
      if (typeof MediaRecorder === 'undefined') {
        throw new Error('Video export is not supported in this browser. Open in Chrome or Safari.');
      }
      this.stopPreview();
      const candidates = [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ];
      const mimeType = candidates.find(m => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(m)) || '';
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
      const stream = this.canvas.captureStream(FPS);
      let audioCtx = null, srcNode = null;
      if (this.audioBuf) {
        const AC = global.AudioContext || global.webkitAudioContext;
        if (AC) {
          audioCtx = new AC();
          if (audioCtx.state === 'suspended') await audioCtx.resume();
          const dest = audioCtx.createMediaStreamDestination();
          srcNode = audioCtx.createBufferSource();
          srcNode.buffer = this.audioBuf;
          srcNode.connect(dest);
          dest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
        }
      }
      const chunks = [];
      let rec;
      try {
        rec = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: 10_000_000 } : { videoBitsPerSecond: 10_000_000 });
      } catch (_) {
        rec = new MediaRecorder(stream);
      }
      rec.ondataavailable = e => { if (e.data && e.data.size > 0) chunks.push(e.data); };
      const doneP = new Promise((resolve, reject) => {
        rec.onstop = () => resolve(new Blob(chunks, { type: rec.mimeType || mimeType || `video/${ext}` }));
        rec.onerror = e => reject(e.error || new Error('Recording failed.'));
      });

      this.renderFrame(0, false);
      rec.start(500);
      if (srcNode) srcNode.start(0);
      const startT = performance.now();
      const totalMs = this.dur * 1000;
      try {
        await new Promise((resolve, reject) => {
          const tick = () => {
            try {
              const elapsed = Math.max(0, performance.now() - startT);
              const fi = Math.min(this.totalF - 1, Math.floor((elapsed / 1000) * FPS));
              this.renderFrame(fi, false);
              if (onProgress) onProgress(Math.min(99, Math.round((elapsed / totalMs) * 100)));
              if (elapsed >= totalMs) return resolve();
              requestAnimationFrame(tick);
            } catch (err) { reject(err); }
          };
          requestAnimationFrame(tick);
        });
      } finally {
        if (rec.state !== 'inactive') { try { rec.stop(); } catch (_) {} }
        if (srcNode) { try { srcNode.stop(); } catch (_) {} }
        if (audioCtx) { try { await audioCtx.close(); } catch (_) {} }
        stream.getTracks().forEach(t => t.stop());
      }
      const blob = await doneP;
      const finalExt = (blob.type || '').includes('mp4') ? 'mp4' : 'webm';
      if (onProgress) onProgress(100);
      return { blob, ext: finalExt };
    }
  }

  global.WhatsAppWrapped = {
    parseWhatsAppChat,
    parseWhatsAppText,
    makeSampleChat,
    WhatsAppReelEngine,
  };
})(window);
