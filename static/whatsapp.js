/* WhatsApp Wrapped v2 — 100% browser-local parser + Emerald Chat-UI 8-scene viral reel engine */
(function (global) {
  'use strict';

  const W = 1080, H = 1920, FPS = 30;
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const DOWS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const DOW_ORD = [1, 2, 3, 4, 5, 6, 0]; // MON..SUN

  const F_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif';
  const F_DISP = '"Roboto Condensed", "Arial Narrow", system-ui, -apple-system, Roboto, sans-serif';
  const F_SERIF = 'Georgia, "Times New Roman", serif';
  const F_MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';

  // Unique WhatsApp Midnight Emerald x Ivory x Mint x Coral x Gold palette
  const P = {
    bgDark: '#041410',
    bgMid: '#07221B',
    card: '#0D2E25',
    cardAlt: '#113A2F',
    bubbleIn: '#183C32',
    bubbleOut: '#005C4B',
    mint: '#25D366',
    teal: '#00E5B8',
    ivory: '#FAF6EE',
    muted: '#9BC0B3',
    gold: '#FFCF54',
    coral: '#FF6B4A',
    rose: '#FF5C8A',
    blueTick: '#53BDEB',
    lav: '#BBA6FF',
    ink: '#071612',
  };

  const STOP_WORDS = new Set([
    'the', 'and', 'for', 'you', 'that', 'this', 'with', 'have', 'not', 'but', 'from', 'are', 'was',
    'were', 'your', 'just', 'what', 'when', 'will', 'can', 'all', 'about', 'out', 'one', 'get', 'got',
    'like', 'now', 'too', 'its', 'how', 'she', 'him', 'his', 'her', 'our', 'they', 'them', 'then',
    'than', 'there', 'here', 'been', 'also', 'did', 'does', 'had', 'has', 'don', 'dont', 'ain',
    'http', 'https', 'www', 'com', 'media', 'omitted', 'null', 'deleted', 'message', 'edited', 'call',
    'voice', 'video', 'image', 'audio', 'sticker', 'gif', 'hai', 'hain', 'hoon', 'hun', 'tha', 'thi',
    'kya', 'kyu', 'kyun', 'kaise', 'nahi', 'nhi', 'nahin', 'haan', 'han', 'bhi', 'aur', 'par',
    'phir', 'fir', 'abhi', 'mein', 'mai', 'main', 'mera', 'meri', 'mere', 'tera', 'teri', 'tere', 'tum',
    'aap', 'kar', 'karo', 'karke', 'raha', 'rahi', 'rahe', 'gaya', 'gayi', 'gaye', 'ho', 'hua', 'hue',
    'toh', 'woh', 'yeh', 'ye', 'wo', 'koi', 'kuch', 'sab', 'bahut', 'bht', 'bohot', 'liye', 'wala',
    'wali', 'wale', 'se', 'ko', 'ka', 'ki', 'ke', 'ne', 'pe', 'hi', 'na', 'ya', 'ek', 'do', 'mat',
    'ab', 'kab', 'jab', 'tab', 'tak', 'baad', 'pehle', 'sath', 'saath', 'mujhe', 'tujhe', 'hume',
    'unhe', 'usko', 'isko', 'kisi', 'de', 'le', 'ja', 'aa', 'di', 'li', 'thi', 'tha', 'ok', 'okay',
    'okk', 'hmm', 'hmmm', 'yeah', 'yep', 'yes', 'nope', 'bro', 'arey', 'arre', 'acha', 'accha',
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
    /added .+$/i,
    /\bleft$/i,
    /\bremoved .+$/i,
    /missed (voice|video) call/i,
    /security code changed/i,
    /waiting for this message/i,
    /this chat is now/i,
  ];

  const EMOJI_RE = /(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)/gu;

  function clamp01(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }
  function lerp(a, b, u) { return a + (b - a) * u; }
  function eOutExpo(u) { u = clamp01(u); return u >= 1 ? 1 : 1 - Math.pow(2, -10 * u); }
  function eOutCubic(u) { u = clamp01(u); return 1 - Math.pow(1 - u, 3); }
  function eIOQuint(u) { u = clamp01(u); return u < 0.5 ? 16 * u ** 5 : 1 - Math.pow(-2 * u + 2, 5) / 2; }
  function eOutBack(u, s = 1.6) { u = clamp01(u); return 1 + (s + 1) * Math.pow(u - 1, 3) + s * Math.pow(u - 1, 2); }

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

  function shortName(s, max = 12) {
    const clean = String(s || 'Friend').replace(/^~\s*/, '').trim();
    const first = clean.split(/\s+/)[0] || clean;
    return first.length > max ? first.slice(0, max - 1) + '.' : first;
  }

  function parseDateParts(dateStr, timeStr, dmy) {
    const dm = dateStr.match(/^(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{1,4})$/);
    if (!dm) return null;
    const a = parseInt(dm[1], 10), b = parseInt(dm[2], 10), c = parseInt(dm[3], 10);
    let y, m, d;
    if (a > 1000) { y = a; m = b; d = c; }
    else {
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
    return { dt, ts: dt.getTime(), y, m, d, hh, dow: dt.getDay() };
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
    return secondGt12 <= firstGt12;
  }

  function fmtHour(h) {
    if (h === 0) return '12 AM';
    if (h < 12) return `${h} AM`;
    if (h === 12) return '12 PM';
    return `${h - 12} PM`;
  }

  function fmtHourLong(h) {
    if (h === 0) return '12:00 AM';
    if (h < 12) return `${h}:00 AM`;
    if (h === 12) return '12:00 PM';
    return `${h - 12}:00 PM`;
  }

  function fmtShortDay(iso) {
    if (!iso || iso.length < 10) return '';
    const m = parseInt(iso.slice(5, 7), 10);
    const d = parseInt(iso.slice(8, 10), 10);
    return (m && d) ? `${MONTHS[m - 1]} ${d}` : '';
  }

  function fmtReply(min) {
    if (!Number.isFinite(min) || min <= 0) return '—';
    if (min < 1) return '<1m';
    if (min < 60) return `${Math.round(min)}m`;
    const hrs = min / 60;
    return hrs < 24 ? `${Math.round(hrs * 10) / 10}h` : `${Math.round(hrs / 24)}d`;
  }

  function fmtGap(days) {
    if (days < 1) return `${Math.max(1, Math.round(days * 24))} hrs`;
    return `${Math.round(days)} day${Math.round(days) === 1 ? '' : 's'}`;
  }

  function parseWhatsAppText(rawText, fileName) {
    const lines = rawText.split(/\r?\n/);
    const dmy = detectDMY(lines);

    const reAndroid = /^(\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?)\s*[-–]\s*([^:]+?):\s(.*)$/i;
    const reIOS = /^\[(\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?)\]\s*([^:]+?):\s(.*)$/i;

    const msgs = [];
    for (let i = 0; i < lines.length; i++) {
      const ln = cleanText(lines[i]);
      if (!ln) continue;
      const m = ln.match(reIOS) || ln.match(reAndroid);
      if (m) {
        const dp = parseDateParts(m[1], m[2].replace(/\./g, '').trim(), dmy);
        if (!dp) continue;
        const sender = cleanText(m[3]);
        const text = cleanText(m[4]);
        if (!sender || SYSTEM_PATTERNS.some(rx => rx.test(text))) continue;
        msgs.push({ ...dp, sender, text, day: `${dp.y}-${String(dp.m).padStart(2, '0')}-${String(dp.d).padStart(2, '0')}` });
      } else if (msgs.length > 0 && !/^\[?\d{1,4}[\/.\-]\d{1,2}[\/.\-]\d{1,4}/.test(ln)) {
        if (msgs[msgs.length - 1].text.length < 600) msgs[msgs.length - 1].text += ' ' + ln;
      }
    }

    if (msgs.length < 5) {
      throw new Error('Could not find enough messages. Export chat as "Without Media" (.txt) from WhatsApp.');
    }

    msgs.sort((a, b) => a.ts - b.ts);
    const yrCounts = {};
    for (const msg of msgs) yrCounts[msg.y] = (yrCounts[msg.y] || 0) + 1;
    const years = Object.keys(yrCounts).map(Number).sort((a, b) => b - a);
    const targetYear = years.find(y => yrCounts[y] >= 25) || years[0];
    const scoped = yrCounts[targetYear] >= 25 ? msgs.filter(m => m.y === targetYear) : msgs;
    const yearLabel = (yrCounts[targetYear] >= 25 || years.length === 1) ? String(targetYear) : 'ALL TIME';

    const senderStats = {};
    const ensure = s => {
      if (!senderStats[s]) {
        senderStats[s] = { count: 0, words: 0, first: 0, replies: [], doubleTexts: 0, dryCount: 0, questions: 0, laughs: 0, media: 0, longMsgs: 0 };
      }
      return senderStats[s];
    };

    const hourly = new Array(24).fill(0);
    const monthly = new Array(12).fill(0);
    const dowCounts = new Array(7).fill(0);
    const heat = Array.from({ length: 7 }, () => new Array(24).fill(0));
    const dayCounts = {};
    const wordCounts = {};
    const emojiCounts = {};
    const shortPhraseCounts = {};

    let totalWords = 0, mediaCount = 0, deletedCount = 0, linkCount = 0, questionCount = 0;
    let sorryCount = 0, laughCount = 0, loveCount = 0, gnCount = 0, okCount = 0, nightCount = 0, weekendCount = 0;
    let longestGapDays = 0, longestGapFrom = '', longestGapTo = '';
    let maxRun = 1, curRun = 1, curRunSender = '';

    let prev = null;
    for (const msg of scoped) {
      const ss = ensure(msg.sender);
      ss.count++;
      hourly[msg.hh]++;
      monthly[msg.m - 1]++;
      dowCounts[msg.dow]++;
      heat[msg.dow][msg.hh]++;
      dayCounts[msg.day] = (dayCounts[msg.day] || 0) + 1;
      if (msg.hh >= 23 || msg.hh <= 4) nightCount++;
      if (msg.dow === 0 || msg.dow === 6) weekendCount++;

      // Double/triple-text streak tracking
      if (prev && msg.sender === prev.sender && (msg.ts - prev.ts) / 60000 < 30) {
        curRun++;
        if (curRun === 3) ss.doubleTexts++;
        if (curRun > maxRun) { maxRun = curRun; curRunSender = msg.sender; }
      } else {
        curRun = 1;
      }

      // Silence / ghosting & reply latency
      if (prev) {
        const gapMin = (msg.ts - prev.ts) / 60000;
        const gapDays = gapMin / 1440;
        if (gapDays > longestGapDays && msg.y === prev.y) {
          longestGapDays = gapDays;
          longestGapFrom = prev.day;
          longestGapTo = msg.day;
        }
        if (gapMin >= 360) ss.first++;
        else if (gapMin >= 0 && gapMin <= 360 && msg.sender !== prev.sender) {
          if (ss.replies.length < 4000) ss.replies.push(gapMin);
        }
      } else {
        ss.first++;
      }

      const low = msg.text.toLowerCase();
      if (/^<media omitted>|(image|video|audio|sticker|gif|document) omitted/.test(low)) {
        mediaCount++; ss.media++;
      } else if (/this message was deleted|you deleted this message/.test(low)) {
        deletedCount++;
      } else {
        if (/https?:\/\//.test(low)) linkCount++;
        if (msg.text.includes('?')) { questionCount++; ss.questions++; }
        if (/\bsorry\b|\bsry\b|\bmaaf\b/.test(low)) sorryCount++;
        if (/\bhaha|\blol\b|\blmao|\brofl|\bhehe|😂|🤣/.test(low)) { laughCount++; ss.laughs++; }
        if (/\bgood\s*night|\bgn\b|\bsoja|\bsone\b/.test(low)) gnCount++;
        if (/^\s*(ok|okay|okk|hmm|hmmm|k|kk)\s*[.!]*\s*$/.test(low)) okCount++;
        if (/\blove\b|\bmiss\b|\bproud\b|\bthank|\bcute\b|❤️|❤|💕|🥰|😘|😍/.test(low)) loveCount++;

        // Emojis
        const ems = msg.text.match(EMOJI_RE);
        if (ems) {
          for (const e of ems) emojiCounts[e] = (emojiCounts[e] || 0) + 1;
        }

        // Words & short repeated phrases
        const cleaned = low.replace(/https?:\/\/\S+/g, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
        const words = cleaned ? cleaned.split(' ') : [];
        totalWords += words.length;
        ss.words += words.length;
        if (words.length <= 2 && words.length >= 1) ss.dryCount++;
        if (words.length >= 15) ss.longMsgs++;
        for (const w of words) {
          if (w.length >= 3 && !STOP_WORDS.has(w) && !/^\d+$/.test(w)) {
            wordCounts[w] = (wordCounts[w] || 0) + 1;
          }
        }
        if (words.length >= 2 && words.length <= 5 && cleaned.length >= 6 && cleaned.length <= 28) {
          shortPhraseCounts[cleaned] = (shortPhraseCounts[cleaned] || 0) + 1;
        }
      }
      prev = msg;
    }

    const medianOf = arr => {
      if (!arr || !arr.length) return 0;
      const s = arr.slice().sort((a, b) => a - b);
      const mid = Math.floor(s.length / 2);
      return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
    };

    const sortedSenders = Object.entries(senderStats).sort((a, b) => b[1].count - a[1].count);
    const isGroup = sortedSenders.length > 2;
    const totalMsgs = scoped.length;
    const topSenders = sortedSenders.slice(0, 4).map(([name, d]) => ({
      name: shortName(name, 12),
      fullName: name,
      count: d.count,
      pct: Math.round((d.count / totalMsgs) * 100),
      avgWords: d.count > 0 ? Math.round((d.words / d.count) * 10) / 10 : 0,
      firstCount: d.first,
      replyMin: medianOf(d.replies),
      doubleTexts: d.doubleTexts,
      dryPct: d.count > 0 ? Math.round((d.dryCount / d.count) * 100) : 0,
      questions: d.questions,
      laughs: d.laughs,
      longMsgs: d.longMsgs,
    }));

    const firstTotal = Math.max(1, topSenders.reduce((acc, s) => acc + s.firstCount, 0));
    topSenders.forEach(s => { s.firstPct = Math.round((s.firstCount / firstTotal) * 100); });

    // Streaks
    const daysSorted = Object.keys(dayCounts).sort();
    let bestStreak = 1, curStreak = 1;
    for (let i = 1; i < daysSorted.length; i++) {
      const diff = (new Date(daysSorted[i]) - new Date(daysSorted[i - 1])) / 86400000;
      if (diff >= 0.9 && diff <= 1.1) { curStreak++; if (curStreak > bestStreak) bestStreak = curStreak; }
      else curStreak = 1;
    }

    const peakDay = Object.entries(dayCounts).sort((a, b) => b[1] - a[1])[0] || ['', 0];
    let peakHour = 0; for (let h = 1; h < 24; h++) if (hourly[h] > hourly[peakHour]) peakHour = h;
    let peakDow = 0; for (let d = 1; d < 7; d++) if (dowCounts[d] > dowCounts[peakDow]) peakDow = d;
    let peakMo = 0; for (let m = 1; m < 12; m++) if (monthly[m] > monthly[peakMo]) peakMo = m;

    const topWords = Object.entries(wordCounts).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([word, count]) => ({ word: word.toUpperCase(), count }));
    const topEmojis = Object.entries(emojiCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([emoji, count]) => ({ emoji, count }));
    const topPhrases = Object.entries(shortPhraseCounts).filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([phrase, count]) => ({ phrase, count }));

    // Funny real-world comparison for total words
    const readMin = Math.max(1, Math.round(totalWords / 210));
    const novelPct = Math.max(1, Math.round((totalWords / 77000) * 100)); // vs Harry Potter #1 (77k words)

    // Dynamic mood scores (%)
    const moodTotal = Math.max(1, laughCount + loveCount + sorryCount + questionCount);
    const moods = [
      { label: 'COMEDY & LAUGHS', count: laughCount, pct: Math.round((laughCount / moodTotal) * 100), col: P.gold },
      { label: 'SOFT & AFFECTION', count: loveCount, pct: Math.round((loveCount / moodTotal) * 100), col: P.rose },
      { label: 'CURIOSITY (?)', count: questionCount, pct: Math.round((questionCount / moodTotal) * 100), col: P.teal },
      { label: 'SORRY / DRAMA', count: sorryCount, pct: Math.round((sorryCount / moodTotal) * 100), col: P.coral },
    ].sort((a, b) => b.count - a.count);

    // Dynamic Green Flags & Red Flags (100% derived from real data!)
    const s0 = topSenders[0] || { name: 'You', pct: 50, replyMin: 5, doubleTexts: 0, dryPct: 20, firstPct: 50 };
    const s1 = topSenders[1] || { name: 'Them', pct: 50, replyMin: 5, doubleTexts: 0, dryPct: 20, firstPct: 50 };
    const greenFlags = [];
    const redFlags = [];

    if (bestStreak >= 7) greenFlags.push(`${bestStreak}-day non-stop streak`);
    if (Math.min(s0.replyMin || 99, s1.replyMin || 99) <= 5) greenFlags.push(`Lightning ${fmtReply(Math.min(s0.replyMin || 99, s1.replyMin || 99))} replies`);
    if (laughCount >= 20) greenFlags.push(`Laughed together ${laughCount.toLocaleString()}x`);
    if (loveCount >= 10) greenFlags.push(`${loveCount.toLocaleString()} soft / love moments`);
    if (Math.abs(s0.pct - s1.pct) <= 14 && !isGroup) greenFlags.push('Super balanced 50/50 energy');
    if (greenFlags.length < 3) greenFlags.push(`${daysSorted.length} days staying connected`);
    if (greenFlags.length < 3) greenFlags.push(`${mediaCount.toLocaleString()} memories shared`);

    if (nightCount / totalMsgs >= 0.22) redFlags.push(`${Math.round((nightCount / totalMsgs) * 100)}% texts after 11 PM`);
    const dtChamp = s0.doubleTexts >= s1.doubleTexts ? s0 : s1;
    if (dtChamp.doubleTexts >= 3) redFlags.push(`${dtChamp.name} double-texted ${dtChamp.doubleTexts}x`);
    if (longestGapDays >= 2) redFlags.push(`${fmtGap(longestGapDays)} silent ghost gap`);
    if (okCount >= 10) redFlags.push(`${okCount} dry "ok / hmm" replies`);
    if (sorryCount >= 8) redFlags.push(`Said "sorry" ${sorryCount} times`);
    if (redFlags.length < 3 && Math.abs(s0.pct - s1.pct) > 16) redFlags.push(`${s0.name} carried ${s0.pct}% alone`);
    if (redFlags.length < 3 && deletedCount >= 3) redFlags.push(`${deletedCount} suspicious deleted msgs`);
    if (redFlags.length < 3) redFlags.push(`Peak hour chaos: ${fmtHour(peakHour)}`);

    // Compatibility / Chat Energy Score (62..99)
    let score = 62;
    score += Math.min(12, Math.round(bestStreak / 2.5));
    score += Math.max(0, 10 - Math.round(Math.abs(s0.pct - 50) / 3));
    score += Math.min(8, Math.round((laughCount / Math.max(1, totalMsgs)) * 55));
    score += Math.min(7, (Math.min(s0.replyMin || 30, s1.replyMin || 30) <= 5 ? 7 : 3));
    score = Math.max(55, Math.min(99, score));

    // Archetype & title
    let archetype = 'GOLDEN DUO';
    let subArch = 'zero fake energy. 100% real lore.';
    if (isGroup) { archetype = 'CHAOS SQUAD'; subArch = `${sortedSenders.length} legends. zero sleep.`; }
    else if (nightCount / totalMsgs >= 0.30) { archetype = '3AM CONFIDANTS'; subArch = 'the whole world sleeps. you two talk.'; }
    else if (s0.pct >= 62) { archetype = 'CARRIED HARD'; subArch = `${s0.name} kept this chat on life support.`; }
    else if (Math.abs((s0.replyMin || 0) - (s1.replyMin || 0)) >= 12) { archetype = 'FAST vs CHILL'; subArch = 'instant replier meets "sorry saw late".'; }
    else if (laughCount / totalMsgs >= 0.14) { archetype = 'COMEDY CLUB'; subArch = 'literally zero serious conversations.'; }
    else if (bestStreak >= 20) { archetype = 'UNBREAKABLE'; subArch = `${bestStreak} days straight without missing.`; }

    let chatTitle = 'WhatsApp Chat';
    if (isGroup && fileName) {
      chatTitle = fileName.replace(/\.txt$/i, '').replace(/^WhatsApp Chat with\s*/i, '').replace(/[_]+/g, ' ').trim().slice(0, 22);
    } else if (topSenders.length >= 2) {
      chatTitle = `${topSenders[0].name} × ${topSenders[1].name}`;
    } else if (topSenders.length === 1) {
      chatTitle = topSenders[0].name;
    }

    const defaultPunchline = isGroup
      ? `${sortedSenders.length} members · ${totalMsgs.toLocaleString()} texts · Score ${score}/100`
      : `${s0.name} ${s0.pct}% vs ${s1.name} ${s1.pct}% · ${score}/100 vibe`;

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
        first_day_label: fmtShortDay(daysSorted[0] || ''),
        total_msgs: totalMsgs,
        total_words: totalWords,
        read_min: readMin,
        novel_pct: novelPct,
        days_active: daysSorted.length,
        avg_per_day: Math.round(totalMsgs / Math.max(1, daysSorted.length)),
        longest_streak: bestStreak,
        max_run: maxRun,
        max_run_sender: shortName(curRunSender || s0.name, 12),
        longest_gap_days: Math.round(longestGapDays * 10) / 10,
        longest_gap_label: fmtGap(longestGapDays),
        longest_gap_range: longestGapFrom ? `${fmtShortDay(longestGapFrom)} → ${fmtShortDay(longestGapTo)}` : '',
        peak_day_label: fmtShortDay(peakDay[0]),
        peak_day_count: peakDay[1],
        peak_hour: peakHour,
        peak_hour_label: fmtHourLong(peakHour),
        peak_dow_label: DOWS[peakDow],
        peak_month_label: MONTHS[peakMo],
        peak_month_count: monthly[peakMo],
        weekend_pct: Math.round((weekendCount / totalMsgs) * 100),
        night_pct: Math.round((nightCount / totalMsgs) * 100),
        media_count: mediaCount,
        deleted_count: deletedCount,
        link_count: linkCount,
        question_count: questionCount,
        sorry_count: sorryCount,
        laugh_count: laughCount,
        love_count: loveCount,
        gn_count: gnCount,
        ok_count: okCount,
        hourly, monthly, heat,
        top_senders: topSenders,
        top_words: topWords,
        top_emojis: topEmojis,
        top_phrases: topPhrases,
        moods,
        green_flags: greenFlags.slice(0, 3),
        red_flags: redFlags.slice(0, 3),
        score,
        archetype,
        sub_arch: subArch,
        default_punchline: defaultPunchline,
        // Compatibility with /api/orders
        total_km: totalWords,
        trips: totalMsgs,
        pct_earth: score,
      },
    };
  }

  async function parseWhatsAppChat(file, onStatus) {
    if (onStatus) onStatus('Reading chat locally (never uploaded)...');
    const text = await file.text();
    const fileHash = await hashText('wa2:' + text);
    const parsed = parseWhatsAppText(text, file.name || 'chat.txt');
    parsed.file_hash = fileHash;
    return parsed;
  }

  function makeSampleChat() {
    const lines = [];
    const poolA = [
      'haha seriously?! 😂😂', 'sorry yaar late ho gaya 🥺', 'bhai sun ek crazy baat batau',
      'good night sleep well ❤️', 'kal chai pe chalte hain?', 'miss you bro honestly',
      'are you still awake??', 'https://instagram.com/reel/abc', 'lmao dead 😂',
      'ok ok done milte hain', 'love this vibe so much 💕', '<Media omitted>',
    ];
    const poolB = [
      'haha no way!! 😂', 'haan batao kya hua?', 'ok', 'hmm dekh ke batata hoon',
      'good night ❤️', 'sorry phone silent tha', 'arey kal subah call kar',
      'epic 😂🔥', 'love you yaar thank you 🥰', '<Media omitted>', 'this message was deleted',
    ];
    let seed = 7777;
    const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const weights = [48, 30, 56, 42, 68, 74, 92, 84, 70, 88, 104, 130];
    for (let m = 0; m < 12; m++) {
      const cnt = weights[m] * 3;
      for (let i = 0; i < cnt; i++) {
        const d = 1 + Math.floor(rnd() * 27);
        const hrR = rnd();
        const hh = hrR < 0.30 ? 1 : (hrR < 0.50 ? 23 : (hrR < 0.65 ? 0 : (hrR < 0.80 ? 21 : 10 + Math.floor(rnd() * 11))));
        const mm = Math.floor(rnd() * 60);
        const isA = rnd() < 0.56;
        const msg = isA ? poolA[Math.floor(rnd() * poolA.length)] : poolB[Math.floor(rnd() * poolB.length)];
        lines.push(`${String(d).padStart(2, '0')}/${String(m + 1).padStart(2, '0')}/2026, ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} - ${isA ? 'Aarav' : 'Riya'}: ${msg}`);
      }
    }
    const parsed = parseWhatsAppText(lines.join('\n'), 'Demo_Chat.txt');
    parsed.file_hash = 'demo_whatsapp_2026_v2';
    parsed.isDemo = true;
    return parsed;
  }

  // Smooth lo-fi / upbeat modern pop-electronic synth audio via Web Audio API
  async function buildAudio(duration, style) {
    if (style === 'none') return null;
    const AC = global.OfflineAudioContext || global.webkitOfflineAudioContext;
    if (!AC) return null;
    const sr = 44100;
    const n = Math.floor(sr * duration);
    const ctx = new AC(2, n, sr);
    const bpm = style === 'chill' ? 98 : 122;
    const beat = 60 / bpm;
    const barLen = beat * 4;
    const chords = [
      [164.81, 207.65, 246.94, 311.13], // Emaj7
      [138.59, 164.81, 207.65, 246.94], // C#m7
      [110.00, 164.81, 207.65, 246.94], // Amaj9
      [123.47, 185.00, 220.00, 246.94], // B6sus
    ];
    const master = ctx.createGain();
    master.gain.value = 0.6;
    master.connect(ctx.destination);

    const nzBuf = ctx.createBuffer(1, sr, sr);
    const nd = nzBuf.getChannelData(0);
    for (let i = 0; i < sr; i++) nd[i] = Math.random() * 2 - 1;

    for (let b = 0; b < Math.ceil(duration / barLen); b++) {
      const tb = b * barLen;
      const ch = chords[b % chords.length];
      ch.forEach(freq => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        g.gain.setValueAtTime(0.0001, tb);
        g.gain.exponentialRampToValueAtTime(0.055, tb + 0.14);
        g.gain.exponentialRampToValueAtTime(0.0001, Math.min(duration, tb + barLen));
        osc.connect(g); g.connect(master);
        osc.start(tb); osc.stop(Math.min(duration, tb + barLen + 0.02));
      });
      // Soft pluck sparkle
      for (let p = 0; p < 4; p++) {
        const tp = tb + p * beat + (p % 2 ? beat * 0.5 : 0);
        if (tp >= duration) break;
        const po = ctx.createOscillator();
        const pg = ctx.createGain();
        po.type = 'triangle';
        po.frequency.value = ch[p % ch.length] * 2;
        pg.gain.setValueAtTime(style === 'chill' ? 0.045 : 0.06, tp);
        pg.gain.exponentialRampToValueAtTime(0.0008, tp + 0.3);
        po.connect(pg); pg.connect(master);
        po.start(tp); po.stop(tp + 0.32);
      }
      for (let k = 0; k < 4; k++) {
        const tk = tb + k * beat;
        if (tk >= duration) break;
        if (style !== 'chill' || k === 0 || k === 2) {
          const ko = ctx.createOscillator();
          const kg = ctx.createGain();
          ko.frequency.setValueAtTime(125, tk);
          ko.frequency.exponentialRampToValueAtTime(42, tk + 0.13);
          kg.gain.setValueAtTime(style === 'chill' ? 0.28 : 0.42, tk);
          kg.gain.exponentialRampToValueAtTime(0.001, tk + 0.22);
          ko.connect(kg); kg.connect(master);
          ko.start(tk); ko.stop(tk + 0.24);
        }
        if (k === 1 || k === 3) {
          const ns = ctx.createBufferSource();
          ns.buffer = nzBuf;
          const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1700;
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(style === 'chill' ? 0.09 : 0.15, tk);
          ng.gain.exponentialRampToValueAtTime(0.001, tk + 0.11);
          ns.connect(bp); bp.connect(ng); ng.connect(master);
          ns.start(tk); ns.stop(tk + 0.12);
        }
      }
    }
    // Gentle notification chime at each scene change
    const seg = duration / 8;
    for (let s = 1; s < 8; s++) {
      const tc = s * seg;
      [587.33, 880].forEach((f, idx) => {
        const o = ctx.createOscillator(); const g = ctx.createGain();
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.001, tc + idx * 0.06);
        g.gain.exponentialRampToValueAtTime(0.09, tc + idx * 0.06 + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0005, tc + idx * 0.06 + 0.28);
        o.connect(g); g.connect(master);
        o.start(tc + idx * 0.06); o.stop(tc + idx * 0.06 + 0.3);
      });
    }
    try { return await ctx.startRendering(); } catch (_) { return null; }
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

  function glassCard(ctx, x, y, w, h, r = 30, fill = 'rgba(13,46,37,0.82)', border = 'rgba(37,211,102,0.28)', lw = 2.5) {
    rrect(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = lw;
      ctx.stroke();
    }
  }

  function drawTicks(ctx, x, y, read = true, size = 13) {
    ctx.strokeStyle = read ? P.blueTick : '#8eb1a5';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y + size * 0.5); ctx.lineTo(x + size * 0.35, y + size * 0.85); ctx.lineTo(x + size * 0.95, y + size * 0.15);
    ctx.moveTo(x + size * 0.5, y + size * 0.5); ctx.lineTo(x + size * 0.85, y + size * 0.85); ctx.lineTo(x + size * 1.45, y + size * 0.15);
    ctx.stroke();
  }

  function drawChatBubble(ctx, x, y, w, h, isOut, fill, border) {
    const r = 28;
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - (isOut ? 8 : r));
    if (isOut) {
      ctx.lineTo(x + w + 18, y + h + 2);
      ctx.lineTo(x + w - r, y + h);
    } else {
      ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    }
    ctx.lineTo(x + (isOut ? r : 0), y + h);
    if (!isOut) {
      ctx.lineTo(x - 18, y + h + 2);
      ctx.lineTo(x, y + h - 8);
    } else {
      ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    }
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (border) { ctx.strokeStyle = border; ctx.lineWidth = 2.5; ctx.stroke(); }
  }

  function drawHeader(ctx, stepIdx, label, totalSteps = 8) {
    // Authentic WhatsApp Story Progress Bars at top!
    const barGap = 10, px = 56, py = 74;
    const bw = (W - px * 2 - barGap * (totalSteps - 1)) / totalSteps;
    for (let i = 0; i < totalSteps; i++) {
      rrect(ctx, px + i * (bw + barGap), py, bw, 7, 4);
      ctx.fillStyle = i <= stepIdx ? P.mint : 'rgba(255,255,255,0.18)';
      ctx.fill();
    }
    ctx.textBaseline = 'middle';
    ctx.font = `700 22px ${F_MONO}`;
    ctx.fillStyle = P.teal;
    ctx.textAlign = 'left'; ctx.fillText(label, 58, 122);
    ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(250,246,238,0.72)';
    ctx.fillText(`0${stepIdx + 1} / 0${totalSteps}`, W - 58, 122);
  }

  function drawWallpaper(ctx, t) {
    // Soft ambient emerald background + subtle doodle chat-bubble pattern
    const g = ctx.createRadialGradient(W * 0.22 + Math.sin(t * 0.5) * 80, H * 0.2, 60, W * 0.5, H * 0.55, 1300);
    g.addColorStop(0, '#0E3B2D'); g.addColorStop(0.5, P.bgMid); g.addColorStop(1, P.bgDark);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(37,211,102,0.065)';
    ctx.lineWidth = 2;
    const offY = (t * 14) % 160;
    for (let row = -1; row < 14; row++) {
      for (let col = 0; col < 7; col++) {
        const cx = col * 175 + (row % 2 ? 82 : 20);
        const cy = row * 160 + offY;
        const kind = (row + col * 3 + 14) % 4;
        if (kind === 0) {
          rrect(ctx, cx - 18, cy - 12, 36, 24, 9); ctx.stroke();
        } else if (kind === 1) {
          ctx.beginPath(); ctx.arc(cx, cy, 13, 0, Math.PI * 2); ctx.stroke();
        } else if (kind === 2) {
          ctx.beginPath(); ctx.moveTo(cx - 10, cy); ctx.lineTo(cx, cy - 12); ctx.lineTo(cx + 10, cy); ctx.lineTo(cx, cy + 12); ctx.closePath(); ctx.stroke();
        } else {
          ctx.beginPath(); ctx.moveTo(cx - 12, cy); ctx.lineTo(cx - 4, cy + 8); ctx.lineTo(cx + 12, cy - 8); ctx.stroke();
        }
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
      this.dur = Number((opts && opts.duration) || 36);
      this.music = (opts && opts.music) || 'wrapped_beat';
      this.punchline = (opts && opts.punchline) || this.st.default_punchline || '';
      this.totalF = Math.round(this.dur * FPS);
      this.sceneDur = this.dur / 8;
      this.audioBuf = null;
      this.rafId = null;

      this.off = document.createElement('canvas'); this.off.width = W; this.off.height = H;
      this.octx = this.off.getContext('2d');
      this.off2 = document.createElement('canvas'); this.off2.width = W; this.off2.height = H;
      this.octx2 = this.off2.getContext('2d');
    }

    async prepare(onStatus) {
      if (onStatus) onStatus('Synthesizing soundtrack & chimes...');
      this.audioBuf = await buildAudio(this.dur, this.music);
      if (onStatus) onStatus('Ready!');
    }

    _scene(ctx, idx, lt, t) {
      const st = this.st;
      const s0 = st.top_senders[0] || { name: 'You', pct: 50, count: 0, firstPct: 50, firstCount: 0, replyMin: 0, avgWords: 0, doubleTexts: 0 };
      const s1 = st.top_senders[1] || { name: 'Them', pct: 50, count: 0, firstPct: 50, firstCount: 0, replyMin: 0, avgWords: 0, doubleTexts: 0 };

      ctx.save();
      drawWallpaper(ctx, t);

      if (idx === 0) {
        // S1: LIVE WHATSAPP CHAT REPLAY HOOK
        drawHeader(ctx, 0, `${st.year} · WHATSAPP ARCHIVE`);

        // Top contact bar inside a sleek phone header card
        glassCard(ctx, 64, 185, W - 128, 128, 32, 'rgba(13,46,37,0.94)', 'rgba(37,211,102,0.4)', 3);
        ctx.beginPath(); ctx.arc(134, 249, 40, 0, Math.PI * 2);
        ctx.fillStyle = P.mint; ctx.fill();
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `900 38px ${F_SANS}`; ctx.fillStyle = P.ink;
        ctx.fillText((this.parsed.chatTitle[0] || 'W').toUpperCase(), 134, 250);

        ctx.textAlign = 'left';
        ctx.font = `800 38px ${F_SANS}`; ctx.fillStyle = P.ivory;
        ctx.fillText(this.parsed.chatTitle, 198, 232);
        ctx.font = `600 24px ${F_SANS}`; ctx.fillStyle = P.mint;
        const dots = '.'.repeat(1 + (Math.floor(t * 3) % 3));
        ctx.fillText(lt < 1.1 ? `typing${dots}` : `online · since ${st.first_day_label || st.year}`, 198, 272);

        // Date divider pill
        rrect(ctx, W / 2 - 110, 360, 220, 44, 22);
        ctx.fillStyle = 'rgba(17,58,47,0.92)'; ctx.fill();
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `700 21px ${F_MONO}`; ctx.fillStyle = P.muted;
        ctx.fillText(`${st.year} RECAP`, W / 2, 383);

        // Animated incoming bubble 1
        const b1 = eOutBack(clamp01((lt - 0.15) / 0.42));
        if (b1 > 0.02) {
          ctx.save(); ctx.translate(92, 460 + (1 - b1) * 40); ctx.globalAlpha = clamp01(lt / 0.3);
          drawChatBubble(ctx, 0, 0, 620, 118, false, P.bubbleIn, 'rgba(255,255,255,0.12)');
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.font = `600 34px ${F_SANS}`; ctx.fillStyle = P.ivory;
          ctx.fillText('bro remember how much we', 34, 42);
          ctx.fillText('actually talked this year? 😭', 34, 82);
          ctx.restore();
        }

        // Massive outgoing hero bubble with live counter + double blue ticks
        const b2 = eOutBack(clamp01((lt - 0.72) / 0.50));
        if (b2 > 0.02) {
          const cu = eOutExpo(clamp01((lt - 0.78) / 1.2));
          ctx.save(); ctx.translate(92, 650 + (1 - b2) * 50);
          drawChatBubble(ctx, 0, 0, 880, 405, true, P.bubbleOut, 'rgba(37,211,102,0.55)');
          ctx.textAlign = 'center'; ctx.textBaseline = 'top';
          ctx.font = `700 28px ${F_MONO}`; ctx.fillStyle = P.gold;
          ctx.fillText('WE EXCHANGED', 440, 38);
          ctx.font = `900 170px ${F_DISP}`; ctx.fillStyle = P.ivory;
          ctx.fillText(Math.round(st.total_msgs * cu).toLocaleString(), 440, 76);
          ctx.font = `italic 700 58px ${F_SERIF}`; ctx.fillStyle = P.mint;
          ctx.fillText('messages.', 440, 258);
          ctx.font = `600 26px ${F_MONO}`; ctx.fillStyle = 'rgba(250,246,238,0.82)';
          ctx.fillText(`${st.total_words.toLocaleString()} words  ·  ≈ ${st.read_min} min to read`, 440, 338);
          drawTicks(ctx, 814, 360, true, 14);
          ctx.restore();
        }

        // Fun comparison pill (Harry Potter equivalent!)
        const b3 = eOutBack(clamp01((lt - 1.5) / 0.45));
        if (b3 > 0.02) {
          glassCard(ctx, 88, 1140 + (1 - b3) * 40, W - 176, 155, 32, P.ivory, null, 0);
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.font = `700 25px ${F_MONO}`; ctx.fillStyle = P.bgMid;
          ctx.fillText('REAL-WORLD SCALE', W / 2, 1185);
          ctx.font = `900 52px ${F_DISP}`; ctx.fillStyle = P.ink;
          ctx.fillText(`≈ ${st.novel_pct}% OF A HARRY POTTER BOOK`, W / 2, 1244);
        }

        // Footer teaser
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `700 26px ${F_MONO}`; ctx.fillStyle = P.muted;
        ctx.fillText('100% PRIVATE · NEVER UPLOADED · REAL .TXT', W / 2, 1580);
      } else if (idx === 1) {
        // S2: WHO'S MORE OBSESSED? (Tug-of-war + First Text + Yap Score + Double-Texts!)
        drawHeader(ctx, 1, 'THE OBSESSION AUDIT');
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = `italic 700 50px ${F_SERIF}`; ctx.fillStyle = P.gold;
        ctx.fillText(this.parsed.isGroup ? 'who ran the group chat?' : 'who carried this chat?', 64, 178);
        ctx.font = `900 108px ${F_DISP}`; ctx.fillStyle = P.ivory;
        ctx.fillText('RECEIPTS.', 64, 232);

        // Tug-of-war split bar
        const tu = eOutExpo(clamp01((lt - 0.15) / 0.95));
        glassCard(ctx, 64, 385, W - 128, 290, 34);
        ctx.textAlign = 'left'; ctx.font = `800 32px ${F_MONO}`; ctx.fillStyle = P.mint;
        ctx.fillText('MESSAGE SHARE', 104, 422);
        const bw = W - 208;
        const p0 = (s0.pct / 100) * bw * tu;
        rrect(ctx, 104, 488, bw, 68, 34); ctx.fillStyle = 'rgba(255,255,255,0.08)'; ctx.fill();
        if (p0 > 12) { rrect(ctx, 104, 488, p0, 68, 34); ctx.fillStyle = P.mint; ctx.fill(); }
        if (bw - p0 > 12 && !this.parsed.isGroup) { rrect(ctx, 104 + p0 + 6, 488, Math.max(0, bw - p0 - 6), 68, 34); ctx.fillStyle = P.coral; ctx.fill(); }
        ctx.textAlign = 'left'; ctx.font = `900 44px ${F_SANS}`; ctx.fillStyle = P.mint;
        ctx.fillText(`${s0.name}: ${s0.pct}%`, 104, 582);
        ctx.textAlign = 'right'; ctx.fillStyle = P.coral;
        ctx.fillText(this.parsed.isGroup ? `${st.top_senders.length} active` : `${s1.name}: ${s1.pct}%`, W - 104, 582);

        // 3 Spicy mini duel cards (First Msg, Yap Score, Double-Texts!)
        const duels = [
          ['WHO TEXTS FIRST', `${s0.name} ${s0.firstCount}x`, `${s1.name} ${s1.firstCount}x`, s0.firstCount >= s1.firstCount ? P.mint : P.coral, '(after 6h+ silence)'],
          ['YAP SCORE (WORDS/MSG)', `${s0.name}: ${s0.avgWords}`, `${s1.name}: ${s1.avgWords}`, P.gold, s0.avgWords > s1.avgWords ? `${s0.name} writes essays` : `${s1.name} writes essays`],
          ['DOUBLE-TEXT CHAMP', `${s0.name}: ${s0.doubleTexts}x`, `${s1.name}: ${s1.doubleTexts}x`, P.lav, '(3+ texts in a row!)'],
        ];
        duels.forEach(([title, lTxt, rTxt, acc, sub], i) => {
          const du = eOutBack(clamp01((lt - 0.55 - i * 0.25) / 0.45));
          if (du <= 0.02) return;
          const y0 = 720 + i * 245 + (1 - du) * 55;
          glassCard(ctx, 64, y0, W - 128, 212, 30, P.cardAlt, acc, 2.5);
          ctx.textAlign = 'left'; ctx.font = `700 24px ${F_MONO}`; ctx.fillStyle = acc;
          ctx.fillText(title, 102, y0 + 28);
          ctx.textAlign = 'right'; ctx.font = `600 22px ${F_SANS}`; ctx.fillStyle = P.muted;
          ctx.fillText(sub, W - 102, y0 + 28);
          ctx.textAlign = 'left'; ctx.font = `900 58px ${F_DISP}`; ctx.fillStyle = P.ivory;
          ctx.fillText(lTxt, 102, y0 + 86);
          ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(250,246,238,0.82)';
          ctx.fillText(rTxt, W - 102, y0 + 86);
        });

        // Bottom verdict strip
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `italic 700 40px ${F_SERIF}`; ctx.fillStyle = P.gold;
        ctx.fillText(`record spam: ${st.max_run} msgs in a row (${st.max_run_sender})`, W / 2, 1555);
      } else if (idx === 2) {
        // S3: NOTIFICATION BATTLE — Reply Speed & Longest Ghosting!
        drawHeader(ctx, 2, 'REPLY SPEED & GHOSTING');
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = `900 112px ${F_DISP}`; ctx.fillStyle = P.ivory;
        ctx.fillText('LEFT ON', 64, 178);
        ctx.fillStyle = P.blueTick;
        ctx.fillText('SEEN?', 64, 286);

        // Two stacked iOS/WhatsApp Notification Banners
        const fast = (s0.replyMin || 999) <= (s1.replyMin || 999) ? s0 : s1;
        const slow = fast === s0 ? s1 : s0;
        const cards = [
          [fast, P.mint, 'LIGHTNING FAST REPLIER', 'actually cares about your notifications'],
          [slow, P.coral, 'PROFESSIONALLY BUSY', 'probably saw it & replied mentally'],
        ];
        cards.forEach(([s, acc, tag, desc], i) => {
          const nu = eOutBack(clamp01((lt - 0.18 - i * 0.35) / 0.48));
          if (nu <= 0.02) return;
          const y0 = 465 + i * 280 + (1 - nu) * 60;
          glassCard(ctx, 64, y0, W - 128, 240, 36, 'rgba(13,46,37,0.95)', acc, 3.5);
          // Mini WA icon circle
          ctx.beginPath(); ctx.arc(132, y0 + 70, 30, 0, Math.PI * 2); ctx.fillStyle = acc; ctx.fill();
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.font = `900 28px ${F_SANS}`; ctx.fillStyle = P.ink; ctx.fillText(s.name[0].toUpperCase(), 132, y0 + 71);
          ctx.textAlign = 'left'; ctx.textBaseline = 'top';
          ctx.font = `700 23px ${F_MONO}`; ctx.fillStyle = acc; ctx.fillText(tag, 182, y0 + 44);
          ctx.font = `800 44px ${F_SANS}`; ctx.fillStyle = P.ivory; ctx.fillText(s.name, 182, y0 + 76);
          ctx.font = `600 26px ${F_SANS}`; ctx.fillStyle = P.muted; ctx.fillText(desc, 102, y0 + 160);
          ctx.textAlign = 'right'; ctx.font = `900 100px ${F_DISP}`; ctx.fillStyle = acc;
          ctx.fillText(fmtReply(s.replyMin), W - 102, y0 + 50);
          ctx.font = `700 21px ${F_MONO}`; ctx.fillStyle = P.muted;
          ctx.fillText('MEDIAN REPLY', W - 102, y0 + 166);
        });

        // Dramatic Ghosting Gap Card
        const gu = eOutBack(clamp01((lt - 0.95) / 0.50));
        if (gu > 0.02) {
          glassCard(ctx, 64, 1065 + (1 - gu) * 50, W - 128, 300, 36, P.ivory, null, 0);
          ctx.textAlign = 'center'; ctx.textBaseline = 'top';
          ctx.font = `700 26px ${F_MONO}`; ctx.fillStyle = P.coral;
          ctx.fillText('LONGEST SILENCE IN ' + st.year, W / 2, 1106);
          ctx.font = `900 132px ${F_DISP}`; ctx.fillStyle = P.ink;
          ctx.fillText(st.longest_gap_label.toUpperCase(), W / 2, 1148);
          ctx.font = `italic 700 36px ${F_SERIF}`; ctx.fillStyle = P.bgMid;
          ctx.fillText(st.longest_gap_range ? `(${st.longest_gap_range})` : 'basically inseparable', W / 2, 1296);
        }

        // Daily average pill
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `800 34px ${F_SANS}`; ctx.fillStyle = P.teal;
        ctx.fillText(`avg ${st.avg_per_day} texts every active day  ·  ${st.longest_streak}-day streak`, W / 2, 1520);
      } else if (idx === 3) {
        // S4: MOOD BREAKDOWN + TOP EMOJIS + REPEATED QUOTES
        drawHeader(ctx, 3, 'VIBE & SIGNATURE LINES');
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = `italic 700 50px ${F_SERIF}`; ctx.fillStyle = P.gold;
        ctx.fillText('what did you actually', 64, 178);
        ctx.font = `900 108px ${F_DISP}`; ctx.fillStyle = P.ivory;
        ctx.fillText('SOUND LIKE?', 64, 232);

        // Mood bars
        glassCard(ctx, 64, 385, W - 128, 415, 34);
        ctx.font = `700 24px ${F_MONO}`; ctx.fillStyle = P.teal;
        ctx.fillText('EMOTIONAL DNA', 102, 420);
        st.moods.forEach((m, i) => {
          const mu = eOutExpo(clamp01((lt - 0.15 - i * 0.16) / 0.75));
          const y = 475 + i * 76;
          ctx.textAlign = 'left'; ctx.font = `800 26px ${F_SANS}`; ctx.fillStyle = P.ivory;
          ctx.fillText(m.label, 102, y);
          ctx.textAlign = 'right'; ctx.font = `800 28px ${F_MONO}`; ctx.fillStyle = m.col;
          ctx.fillText(`${Math.round(m.pct * mu)}% (${m.count})`, W - 102, y);
          rrect(ctx, 102, y + 36, W - 204, 18, 9); ctx.fillStyle = 'rgba(255,255,255,0.1)'; ctx.fill();
          if (m.pct > 0) {
            rrect(ctx, 102, y + 36, Math.max(16, (W - 204) * (m.pct / 100) * mu), 18, 9);
            ctx.fillStyle = m.col; ctx.fill();
          }
        });

        // Top Emojis Showcase
        glassCard(ctx, 64, 838, W - 128, 225, 34, P.cardAlt, 'rgba(255,207,84,0.35)', 2.5);
        ctx.textAlign = 'left'; ctx.font = `700 24px ${F_MONO}`; ctx.fillStyle = P.gold;
        ctx.fillText('TOP EMOJIS', 102, 870);
        const ems = st.top_emojis.length ? st.top_emojis : [{ emoji: '💬', count: st.total_msgs }];
        const ew = (W - 204) / ems.length;
        ems.forEach((e, i) => {
          const cx = 102 + ew * (i + 0.5);
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.font = `72px ${F_SANS}`; ctx.fillText(e.emoji, cx, 958);
          ctx.font = `700 24px ${F_MONO}`; ctx.fillStyle = P.ivory;
          ctx.fillText(`×${e.count}`, cx, 1026);
        });

        // Catchphrase Chat Bubbles
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = `700 24px ${F_MONO}`; ctx.fillStyle = P.mint;
        ctx.fillText('YOUR MOST REPEATED PHRASES', 68, 1110);
        const phrases = st.top_phrases.length ? st.top_phrases : st.top_words.slice(0, 3).map(w => ({ phrase: w.word.toLowerCase(), count: w.count }));
        phrases.forEach((ph, i) => {
          const pu = eOutBack(clamp01((lt - 0.65 - i * 0.22) / 0.42));
          if (pu <= 0.02) return;
          const isOut = i % 2 === 1;
          const y = 1168 + i * 116 + (1 - pu) * 30;
          const txt = `"${ph.phrase}"`;
          ctx.font = `800 38px ${F_SANS}`;
          const bw = Math.min(W - 180, ctx.measureText(txt).width + 210);
          const x = isOut ? W - 82 - bw : 82;
          drawChatBubble(ctx, x, y, bw, 92, isOut, isOut ? P.bubbleOut : P.ivory, null);
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.fillStyle = isOut ? P.ivory : P.ink;
          ctx.fillText(txt, x + 32, y + 46);
          ctx.textAlign = 'right'; ctx.font = `700 24px ${F_MONO}`;
          ctx.fillStyle = isOut ? P.mint : P.coral;
          ctx.fillText(`×${ph.count}`, x + bw - 30, y + 46);
        });
      } else if (idx === 4) {
        // S5: 7x24 GITHUB-STYLE ACTIVITY HEATMAP (COMPLETELY NEW!)
        drawHeader(ctx, 4, 'THE 7×24 HEATMAP');
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = `700 26px ${F_MONO}`; ctx.fillStyle = P.mint;
        ctx.fillText(`PEAK: ${st.peak_dow_label} · ${st.peak_hour_label}`, 64, 178);
        ctx.font = `900 112px ${F_DISP}`; ctx.fillStyle = P.ivory;
        ctx.fillText('WHEN YOU', 64, 218);
        ctx.fillStyle = P.gold;
        ctx.fillText('ACTUALLY TALK', 64, 326);

        // 7 columns (MON..SUN) x 24 rows (0..23) -> super readable vertical heatmap!
        glassCard(ctx, 56, 468, W - 112, 920, 34, 'rgba(6,24,19,0.92)', 'rgba(37,211,102,0.28)', 2.5);
        const mxH = Math.max(1, ...st.heat.flat());
        const gx0 = 148, gy0 = 540, gw = W - 232, gh = 810;
        const cw = gw / 7, rh = gh / 24;
        ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
        ctx.font = `800 22px ${F_MONO}`;
        DOW_ORD.forEach((dIdx, col) => {
          ctx.fillStyle = DOWS[dIdx] === st.peak_dow_label ? P.gold : P.muted;
          ctx.fillText(DOWS[dIdx], gx0 + cw * (col + 0.5), gy0 - 12);
        });
        const sweep = eOutExpo(clamp01((lt - 0.1) / 1.3));
        for (let h = 0; h < 24; h++) {
          if (h % 3 === 0 || h === st.peak_hour) {
            ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
            ctx.font = h === st.peak_hour ? `900 22px ${F_MONO}` : `600 19px ${F_MONO}`;
            ctx.fillStyle = h === st.peak_hour ? P.gold : '#6b9487';
            ctx.fillText(fmtHour(h), gx0 - 16, gy0 + rh * (h + 0.5));
          }
          if (h / 24 > sweep + 0.08) continue;
          for (let col = 0; col < 7; col++) {
            const dIdx = DOW_ORD[col];
            const val = st.heat[dIdx][h] / mxH;
            const x = gx0 + col * cw + 4, y = gy0 + h * rh + 3;
            let cFill = 'rgba(255,255,255,0.045)';
            if (val > 0.78) cFill = P.gold;
            else if (val > 0.5) cFill = P.mint;
            else if (val > 0.25) cFill = '#128C5E';
            else if (val > 0) cFill = '#0D4A36';
            rrect(ctx, x, y, cw - 8, rh - 6, 7);
            ctx.fillStyle = cFill; ctx.fill();
          }
        }

        // Bottom 2 stat pills
        glassCard(ctx, 56, 1425, 470, 145, 28, P.cardAlt, P.lav, 2.5);
        glassCard(ctx, 554, 1425, 470, 145, 28, P.cardAlt, P.gold, 2.5);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `900 66px ${F_DISP}`; ctx.fillStyle = P.lav; ctx.fillText(`${st.night_pct}%`, 291, 1480);
        ctx.font = `700 22px ${F_MONO}`; ctx.fillStyle = P.ivory; ctx.fillText('LATE-NIGHT (11PM–4AM)', 291, 1536);
        ctx.font = `900 66px ${F_DISP}`; ctx.fillStyle = P.gold; ctx.fillText(`${st.weekend_pct}%`, 789, 1480);
        ctx.font = `700 22px ${F_MONO}`; ctx.fillStyle = P.ivory; ctx.fillText('WEEKEND ENERGY', 789, 1536);
      } else if (idx === 5) {
        // S6: GREEN FLAGS vs RED FLAGS VERDICT! (MASSIVELY VIRAL!)
        drawHeader(ctx, 5, 'THE OFFICIAL VERDICT');
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.font = `900 106px ${F_DISP}`; ctx.fillStyle = P.ivory;
        ctx.fillText('GREEN FLAGS', W / 2, 180);
        ctx.font = `italic 700 54px ${F_SERIF}`; ctx.fillStyle = P.gold;
        ctx.fillText('vs', W / 2, 288);
        ctx.font = `900 106px ${F_DISP}`; ctx.fillStyle = P.coral;
        ctx.fillText('RED FLAGS', W / 2, 344);

        // Green Flags Card
        const g1 = eOutBack(clamp01((lt - 0.18) / 0.48));
        if (g1 > 0.02) {
          glassCard(ctx, 64, 495 + (1 - g1) * 45, W - 128, 465, 36, 'rgba(13,62,40,0.94)', P.mint, 4);
          ctx.textAlign = 'left'; ctx.textBaseline = 'top';
          ctx.font = `900 36px ${F_MONO}`; ctx.fillStyle = P.mint;
          ctx.fillText('✓  GREEN FLAGS', 104, 535);
          st.green_flags.forEach((f, i) => {
            const fu = eOutCubic(clamp01((lt - 0.35 - i * 0.22) / 0.3));
            const fy = 615 + i * 108;
            ctx.globalAlpha = fu;
            rrect(ctx, 102, fy, W - 204, 82, 20);
            ctx.fillStyle = 'rgba(37,211,102,0.14)'; ctx.fill();
            ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            ctx.font = `800 36px ${F_SANS}`; ctx.fillStyle = P.ivory;
            ctx.fillText(`+  ${f}`, 132, fy + 42);
            ctx.globalAlpha = 1;
          });
        }

        // Red Flags Card
        const r1 = eOutBack(clamp01((lt - 0.72) / 0.48));
        if (r1 > 0.02) {
          glassCard(ctx, 64, 1005 + (1 - r1) * 45, W - 128, 465, 36, 'rgba(64,20,24,0.92)', P.coral, 4);
          ctx.textAlign = 'left'; ctx.textBaseline = 'top';
          ctx.font = `900 36px ${F_MONO}`; ctx.fillStyle = P.coral;
          ctx.fillText('!  RED FLAGS', 104, 1045);
          st.red_flags.forEach((f, i) => {
            const fu = eOutCubic(clamp01((lt - 0.92 - i * 0.22) / 0.3));
            const fy = 1125 + i * 108;
            ctx.globalAlpha = fu;
            rrect(ctx, 102, fy, W - 204, 82, 20);
            ctx.fillStyle = 'rgba(255,107,74,0.16)'; ctx.fill();
            ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
            ctx.font = `800 36px ${F_SANS}`; ctx.fillStyle = P.ivory;
            ctx.fillText(`×  ${f}`, 132, fy + 42);
            ctx.globalAlpha = 1;
          });
        }

        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `italic 700 38px ${F_SERIF}`; ctx.fillStyle = P.gold;
        ctx.fillText('still wouldn’t mute this chat.', W / 2, 1550);
      } else if (idx === 6) {
        // S7: SMOOTH SPLINE AREA CHART + MEDIA/RECEIPT STATS
        drawHeader(ctx, 6, `${st.year} TIMELINE CURVE`);
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.font = `700 26px ${F_MONO}`; ctx.fillStyle = P.teal;
        ctx.fillText(`BUSIEST DAY: ${st.peak_day_label} (${st.peak_day_count} TEXTS)`, 64, 178);
        ctx.font = `900 108px ${F_DISP}`; ctx.fillStyle = P.ivory;
        ctx.fillText('PEAK MONTH:', 64, 218);
        ctx.font = `italic 700 72px ${F_SERIF}`; ctx.fillStyle = P.mint;
        ctx.fillText(`${st.peak_month_label} (${st.peak_month_count.toLocaleString()})`, 64, 336);

        // Glowing Smooth Area Chart
        glassCard(ctx, 56, 465, W - 112, 585, 34);
        const px0 = 104, py0 = 540, pw = W - 208, ph = 420;
        const mMax = Math.max(1, ...st.monthly);
        ctx.strokeStyle = 'rgba(255,255,255,0.09)'; ctx.lineWidth = 2;
        for (let g = 0; g < 4; g++) {
          const gy = py0 + (g * ph) / 3;
          ctx.beginPath(); ctx.moveTo(px0, gy); ctx.lineTo(px0 + pw, gy); ctx.stroke();
        }
        const drawU = eOutExpo(clamp01((lt - 0.15) / 1.2));
        const pts = st.monthly.map((v, i) => [px0 + (i / 11) * pw, py0 + ph - (v / mMax) * (ph * 0.88)]);
        ctx.save();
        ctx.beginPath(); ctx.rect(px0 - 12, py0 - 40, (pw + 24) * drawU, ph + 80); ctx.clip();
        // Area fill
        const ag = ctx.createLinearGradient(0, py0, 0, py0 + ph);
        ag.addColorStop(0, 'rgba(37,211,102,0.52)'); ag.addColorStop(1, 'rgba(37,211,102,0.0)');
        ctx.beginPath(); ctx.moveTo(pts[0][0], py0 + ph);
        pts.forEach(([x, y], i) => {
          if (i === 0) ctx.lineTo(x, y);
          else {
            const cx = (pts[i - 1][0] + x) / 2;
            ctx.bezierCurveTo(cx, pts[i - 1][1], cx, y, x, y);
          }
        });
        ctx.lineTo(pts[11][0], py0 + ph); ctx.closePath(); ctx.fillStyle = ag; ctx.fill();
        // Stroke line
        ctx.beginPath();
        pts.forEach(([x, y], i) => {
          if (i === 0) ctx.moveTo(x, y);
          else {
            const cx = (pts[i - 1][0] + x) / 2;
            ctx.bezierCurveTo(cx, pts[i - 1][1], cx, y, x, y);
          }
        });
        ctx.strokeStyle = P.mint; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.stroke();
        // Peak dot
        const pkIdx = st.monthly.indexOf(mMax);
        const [pkx, pky] = pts[pkIdx];
        ctx.beginPath(); ctx.arc(pkx, pky, 14, 0, Math.PI * 2); ctx.fillStyle = P.gold; ctx.fill();
        ctx.strokeStyle = P.ink; ctx.lineWidth = 4; ctx.stroke();
        ctx.restore();

        // Month labels
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        MONTHS.forEach((m, i) => {
          const isPk = m === st.peak_month_label;
          ctx.font = isPk ? `900 22px ${F_MONO}` : `600 19px ${F_MONO}`;
          ctx.fillStyle = isPk ? P.gold : P.muted;
          ctx.fillText(m, px0 + (i / 11) * pw, py0 + ph + 20);
        });

        // 2x3 Micro-stat Vault Grid
        const vault = [
          [st.media_count.toLocaleString(), 'MEDIA / PICS', P.mint],
          [st.link_count.toLocaleString(), 'LINKS / REELS', P.teal],
          [st.question_count.toLocaleString(), 'QUESTIONS (?)', P.gold],
          [st.gn_count.toLocaleString(), 'GOOD NIGHTS', P.lav],
          [st.sorry_count.toLocaleString(), 'SORRYS SAID', P.coral],
          [st.deleted_count.toLocaleString(), 'DELETED MSGS', P.rose],
        ];
        vault.forEach(([v, l, col], i) => {
          const colI = i % 2, rowI = Math.floor(i / 2);
          const bx = 56 + colI * 494, by = 1095 + rowI * 164;
          glassCard(ctx, bx, by, 474, 142, 26, P.cardAlt, 'rgba(255,255,255,0.1)', 2);
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          ctx.font = `900 66px ${F_DISP}`; ctx.fillStyle = col;
          ctx.fillText(v, bx + 32, by + 58);
          ctx.font = `700 22px ${F_MONO}`; ctx.fillStyle = P.ivory;
          ctx.fillText(l, bx + 34, by + 112);
        });
      } else {
        // S8: SHAREABLE PASSPORT / VIBE SCORE FINALE
        drawHeader(ctx, 7, 'OFFICIAL CHAT PASSPORT');
        const cu = eOutBack(clamp01(lt / 0.55), 1.35);
        ctx.save();
        ctx.translate(W / 2, 920);
        ctx.scale(cu, cu);
        const cw = 930, ch = 1280, x0 = -cw / 2, y0 = -ch / 2;

        // Passport soft emerald glow + ivory border
        rrect(ctx, x0, y0, cw, ch, 44);
        ctx.fillStyle = '#08241C'; ctx.fill();
        ctx.strokeStyle = P.mint; ctx.lineWidth = 6; ctx.stroke();

        // Top Gold Boarding Band
        rrect(ctx, x0 + 3, y0 + 3, cw - 6, 118, 40);
        ctx.fillStyle = P.mint; ctx.fill();
        ctx.fillRect(x0 + 3, y0 + 78, cw - 6, 44);
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.font = `900 32px ${F_MONO}`; ctx.fillStyle = P.ink;
        ctx.fillText(`CHAT PASSPORT  ·  ${st.year} EDITION`, 0, y0 + 62);

        ctx.font = `800 48px ${F_SANS}`; ctx.fillStyle = P.ivory;
        ctx.fillText(this.parsed.chatTitle, 0, y0 + 195);

        // Big Vibe Score Ring
        const su = eOutExpo(clamp01((lt - 0.25) / 1.0));
        ctx.beginPath(); ctx.arc(0, y0 + 375, 118, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.lineWidth = 18; ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, y0 + 375, 118, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (st.score / 100) * su);
        ctx.strokeStyle = P.gold; ctx.lineWidth = 18; ctx.lineCap = 'round'; ctx.stroke();
        ctx.font = `900 92px ${F_DISP}`; ctx.fillStyle = P.gold;
        ctx.fillText(`${Math.round(st.score * su)}`, 0, y0 + 362);
        ctx.font = `700 22px ${F_MONO}`; ctx.fillStyle = P.ivory;
        ctx.fillText('VIBE SCORE / 100', 0, y0 + 422);

        // Archetype title
        ctx.font = `900 92px ${F_DISP}`; ctx.fillStyle = P.mint;
        ctx.fillText(st.archetype, 0, y0 + 572);
        ctx.font = `italic 700 42px ${F_SERIF}`; ctx.fillStyle = P.ivory;
        ctx.fillText(st.sub_arch, 0, y0 + 648);

        // Perforated ticket divider
        ctx.setLineDash([12, 10]); ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(x0 + 48, y0 + 720); ctx.lineTo(x0 + cw - 48, y0 + 720); ctx.stroke();
        ctx.setLineDash([]);

        // 4 Clean KPI Tiles
        const kpis = [
          [st.total_msgs.toLocaleString(), 'MESSAGES', P.mint],
          [`${st.longest_streak} DAYS`, 'STREAK', P.gold],
          [st.peak_hour_label, 'PEAK HOUR', P.teal],
          [st.longest_gap_label.toUpperCase(), 'MAX GAP', P.coral],
        ];
        kpis.forEach(([val, lbl, col], i) => {
          const ci = i % 2, ri = Math.floor(i / 2);
          const tx = x0 + 52 + ci * 424, ty = y0 + 758 + ri * 155;
          rrect(ctx, tx, ty, 402, 134, 24);
          ctx.fillStyle = 'rgba(255,255,255,0.06)'; ctx.fill();
          ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.stroke();
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.font = `900 56px ${F_DISP}`; ctx.fillStyle = col; ctx.fillText(val, tx + 201, ty + 54);
          ctx.font = `700 21px ${F_MONO}`; ctx.fillStyle = P.ivory; ctx.fillText(lbl, tx + 201, ty + 104);
        });

        // Custom punchline bubble
        ctx.font = `700 30px ${F_SANS}`;
        const pw = Math.min(cw - 88, ctx.measureText(this.punchline).width + 68);
        rrect(ctx, -pw / 2, y0 + 1096, pw, 68, 34);
        ctx.fillStyle = P.ivory; ctx.fill();
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = P.ink;
        ctx.fillText(this.punchline, 0, y0 + 1131);

        ctx.font = `700 24px ${F_MONO}`; ctx.fillStyle = P.mint;
        ctx.fillText('SCREENSHOT & SEND TO THIS CHAT', 0, y0 + 1214);
        drawTicks(ctx, 250, y0 + 1205, true, 12);
        ctx.restore();
      }
      ctx.restore();
    }

    _drawWatermark(ctx) {
      ctx.save();
      ctx.translate(W / 2, H / 2); ctx.rotate(-0.42);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = `900 68px ${F_DISP}`;
      ctx.fillStyle = 'rgba(255,255,255,0.20)';
      ctx.fillText('PREVIEW ONLY · UNLOCK HD', 0, -240);
      ctx.fillText('MAPREEL STUDIO · ₹49', 0, 0);
      ctx.fillText('PREVIEW ONLY · UNLOCK HD', 0, 240);
      ctx.restore();
    }

    renderFrame(fi, watermark = false) {
      const t = fi / FPS;
      const sIdx = Math.min(7, Math.floor(t / this.sceneDur));
      const lt = t - sIdx * this.sceneDur;
      const ctx = this.ctx;
      const trD = 0.28;

      if (sIdx > 0 && lt < trD) {
        this._scene(this.octx, sIdx - 1, this.sceneDur - (trD - lt), t);
        this._scene(this.octx2, sIdx, lt, t);
        const e = eIOQuint(lt / trD);
        ctx.drawImage(this.off, 0, 0);
        // Smooth modern slide-push transition (WhatsApp Story feel!)
        const xOff = Math.round((1 - e) * W);
        ctx.drawImage(this.off2, xOff, 0);
        ctx.fillStyle = P.mint;
        ctx.fillRect(xOff - 5, 0, 10, H);
      } else {
        this._scene(ctx, sIdx, lt, t);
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
