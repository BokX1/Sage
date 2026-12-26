// The page is complete without this file. It adds the demo, the scenes that follow the scroll, and the turning leaf.
{
  const root = document.documentElement;
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const $ = (q, from = document) => from.querySelector(q);
  const $$ = (q, from = document) => [...from.querySelectorAll(q)];
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const part = (p, from, to) => clamp((p - from) / (to - from));
  const smooth = (x) => x * x * (3 - 2 * x);
  const make = (tag, name, html = '') => Object.assign(document.createElement(tag), { className: name, innerHTML: html });
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

  const copy = $('#copy');
  copy?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('#cmd').textContent);
      copy.textContent = 'Copied';
    } catch {
      getSelection().selectAllChildren($('#cmd'));
      copy.textContent = 'Press Ctrl+C';
    }
    setTimeout(() => (copy.textContent = 'Copy'), 2000);
  });

  // --- The line you type in, at the bottom of a chat ---
  const writer = (chat) => {
    const box = make('div', 'box', '<p></p><small><b></b><b></b><b></b> Sage is typing</small>');
    box.ariaHidden = 'true';
    chat.append(box);
    const line = $('p', box);
    return {
      type(text) {
        if (line.textContent !== text) line.textContent = text;
      },
      think: (on) => box.classList.toggle('busy', on),
    };
  };

  // --- "Your turn": the answers are ready-made, in the words the bot really uses ---
  const demo = $('#demo');
  if (demo) {
    const at = (name) => `<span class="at">${name}</span>`;
    const asks = {
      lock: { spot: 'general', card: `<b>Stop members from posting in a channel</b><br>channel: ${at('#general')}`, done: `Locked ${at('#general')}` },
      slow: { spot: 'memes', card: `<b>Limit how often members can post</b><br>for: 30s<br>channel: ${at('#memes')}`, done: `Members can post in ${at('#memes')} once every 30s` },
      role: { spot: 'kai', card: `<b>Give a member a role, for good or for a while</b><br>who: ${at('@Kai')}<br>role: ${at('@Artist')}<br>for: 7d`, done: `Gave ${at('@Kai')} the role ${at('@Artist')} for 7d` },
      count: { spot: 'count', card: '<b>Show a live number as a channel name</b><br>what: members', done: `Added the counter ${at('Members: 1,204')}. Delete the channel to remove it.` },
    };
    demo.hidden = false;
    const log = $('.chat ol', demo);
    const chips = $$('.asks button', demo);
    const pen = writer($('.chat', demo));
    let change = 41;
    const say = (face, name, html) => {
      const li = make('li', '', `<span class="face ${face}" aria-hidden="true">${face ? '<svg viewBox="0 0 24 24"><use href="#mark"/></svg>' : 'M'}</span><strong>${name}</strong><div>${html}</div>`);
      log.append(li);
      log.scrollTo({ top: log.scrollHeight, behavior: calm ? 'auto' : 'smooth' });
      return li;
    };
    const keys = (li, html, buttons) => {
      const box = li.lastElementChild;
      const held = box.contains(document.activeElement) || (buttons.length > 1 && document.activeElement === document.body); // the pressed button is gone, so keep the keyboard's place
      box.innerHTML = `<div class="embed">${html}</div>`;
      if (buttons.length) box.append(make('div', 'keys'));
      for (const [label, look, press] of buttons) {
        const key = make('button', look, label);
        key.type = 'button';
        key.addEventListener('click', press, { once: true });
        box.lastElementChild.append(key);
      }
      if (held) ($('button', box) ?? chips.find((chip) => !chip.disabled))?.focus({ preventScroll: true });
      log.scrollTo({ top: log.scrollHeight, behavior: calm ? 'auto' : 'smooth' });
    };
    say('s', 'Sage', '<div class="embed">Raid and rogue staff protection are on.</div>');
    let busy = false;
    const free = () => chips.forEach((chip) => (chip.disabled = busy || chip.classList.contains('done')));
    chips.forEach((chip) => chip.addEventListener('click', async () => {
      const { spot, card, done } = asks[chip.dataset.ask];
      const place = $(`[data-spot="${spot}"]`, demo);
      const words = chip.textContent[0].toLowerCase() + chip.textContent.slice(1);
      chip.classList.add('done');
      busy = true;
      free();
      $('.server', demo).scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
      for (let n = 1; !calm && n <= words.length; n += 2) {
        pen.type(`@Sage ${words.slice(0, n)}`);
        await wait(22);
      }
      if (!calm) await wait(180);
      pen.type('');
      say('', 'Mona', `<p>${at('@Sage')} ${words.replace(/#\w+/g, at)}</p>`);
      pen.think(true);
      await wait(calm ? 200 : 1000);
      pen.think(false);
      const li = say('s', 'Sage', '');
      const again = () => {
        chip.classList.remove('done');
        free();
      };
      keys(li, card, [
        ['Apply', 'yes', () => {
          const id = ++change;
          place.classList.add('on');
          keys(li, done, [['Undo', '', () => {
            place.classList.remove('on');
            again();
            keys(li, done, []);
            keys(say('s', 'Sage', ''), `Undid #${id}: ${done}`, []);
          }]]);
        }],
        ['Cancel', '', () => {
          again();
          keys(li, 'Cancelled. Nothing was changed.', []);
        }],
      ]);
      busy = false;
      free();
    }));
  }

  if (!calm && $('[data-pin]')) {
    root.classList.add('js');

    // --- The leaf: 60 pictures of half a turn. The other half looks the same, so it can turn forever. ---
    const FRAMES = 60;
    const START = 8; // the picture shown before the rest has loaded
    const frames = [];
    let ready = false;
    /** Paints the leaf at any point of its turn. The next picture fades in, so slow turns stay smooth. */
    const paint = (ctx, turn, w, h) => {
      const now = ((turn % FRAMES) + FRAMES) % FRAMES;
      const first = Math.floor(now);
      ctx.globalAlpha = 1;
      ctx.drawImage(frames[first], 0, 0, w, h);
      ctx.globalAlpha = now - first;
      if (now - first > 0.02) ctx.drawImage(frames[(first + 1) % FRAMES], 0, 0, w, h);
      ctx.globalAlpha = 1;
    };
    const canvas = $('.leaf canvas');
    const ctx = canvas.getContext('2d');
    let spin = 0; // one extra half turn when it is ready
    let shown = -1;
    let hero = 0;
    let lean = 0; // it turns towards the mouse
    let aim = 0;
    let leaning = false;
    const draw = () => {
      if (!ready) return;
      const now = START + smooth(hero) * 82 + spin * FRAMES + lean;
      if (Math.abs(now - shown) < 0.02) return;
      shown = now;
      paint(ctx, now, canvas.width, canvas.height);
    };
    const follow = () => {
      lean += (aim - lean) * 0.07;
      leaning = Math.abs(aim - lean) > 0.02 && hero < 1;
      draw();
      if (leaning) requestAnimationFrame(follow);
    };
    if (matchMedia('(hover: hover)').matches) addEventListener('pointermove', (e) => {
      if (hero >= 1) return;
      aim = (e.clientX / innerWidth - 0.5) * 15;
      if (!leaning) requestAnimationFrame(follow);
      leaning = true;
    }, { passive: true });

    const last = make('canvas', '');
    Object.assign(last, { width: 330, height: 900 });
    const turning = $('.install .turn');
    const load = async () => {
      if (navigator.connection?.saveData) return;
      await Promise.all(Array.from({ length: FRAMES }, async (_, n) => {
        const img = new Image();
        img.src = `leaf/${String(n).padStart(2, '0')}.webp`;
        await img.decode();
        frames[n] = img;
      }));
      ready = true;
      draw();
      $('.leaf img').style.visibility = 'hidden';
      turning.append(last);
      pins.forEach((pin) => (pin.last = -1));
      ask();
      const from = performance.now();
      const turn = (now) => {
        const t = clamp((now - from) / 2600);
        spin = 1 - (1 - t) ** 4;
        draw();
        if (t < 1) requestAnimationFrame(turn);
      };
      requestAnimationFrame(turn);
    };
    const begin = () => load().catch(() => {}); // without the pictures, the first one simply stays
    if (document.readyState === 'complete') begin();
    else addEventListener('load', begin);

    // --- The sentence that lights up word by word ---
    const line = $('[data-words] p');
    line.innerHTML = line.textContent.trim().split(/\s+/).map((w) => `<i>${w}</i>`).join(' ');
    const words = $$('i', line);

    // --- The conversation: typed, sent, answered and pressed as you scroll ---
    const talk = $('.talk');
    const feed = $('.chat ol', talk);
    const said = $$('li', feed);
    const request = $('p', said[3]).textContent.replace(/\s+/g, ' ');
    const pen = writer($('.chat', talk));
    const hand = make('span', 'hand', '<svg viewBox="0 0 24 24"><path d="M5 2.5v17l4.4-4.1 2.9 6.4 3-1.4-2.9-6.2 6-.5Z"/></svg>');
    $('.chat', talk).append(hand);
    let known = '';
    const steps = (scene, p, fresh) => {
      const now = p < 0.27 ? 0 : p < 0.5 ? 1 : p < 0.76 ? 2 : 3;
      const count = 3 + (p > 0.17) + (p > 0.29) + (p > 0.57) + (p > 0.86);
      const press = p > 0.76 ? 2 : p > 0.42 ? 1 : 0;
      pen.type(p > 0.17 ? '' : request.slice(0, Math.round(part(p, 0.01, 0.15) * request.length)));
      pen.think(p > 0.19 && p <= 0.29);
      const state = [now, count, press, p > 0.53, p > 0.82, fresh].join();
      if (state === known) return;
      known = state;
      $$('.steps li', scene).forEach((li, n) => li.classList.toggle('on', n === now));
      said.forEach((li, n) => li.classList.toggle('on', n < count));
      const end = said[count - 1];
      const shift = feed.parentElement.clientHeight - end.offsetTop - end.offsetHeight - 18;
      feed.style.setProperty('--y', `${shift}px`);
      const key = $(press === 2 ? '.back' : '.yes', feed);
      const home = $('.chat', talk).getBoundingClientRect();
      const spot = key.getBoundingClientRect();
      const inside = spot.top - feed.getBoundingClientRect().top; // the messages may still be sliding
      if (press) {
        hand.style.setProperty('--x', `${spot.left - home.left + spot.width * 0.6}px`);
        hand.style.setProperty('--y', `${feed.parentElement.getBoundingClientRect().top - home.top + shift + inside + spot.height * 0.55}px`);
      }
      hand.classList.toggle('on', press > 0 && p < 0.95);
      $('.yes', feed).classList.toggle('hit', p > 0.53);
      $('.back', feed).classList.toggle('hit', p > 0.82);
      hand.classList.toggle('press', (p > 0.53 && press === 1) || p > 0.82);
    };

    // --- Staff swipe through flagged messages. 149 right ones unlock the switch, and the last message is handled alone. ---
    const cards = $$('.pile li');
    const swipes = cards.length - 1;
    cards.forEach((card, n) => (card.style.zIndex = cards.length - n));
    const trust = (scene, p) => {
      const at = part(p, 0.03, 0.7) * swipes;
      const gone = cards.map((_, n) => (n < swipes ? smooth(part(at - n, 0.3, 1)) : 0));
      const done = gone.reduce((sum, x) => sum + x);
      cards.forEach((card, n) => {
        card.style.setProperty('--s', gone[n].toFixed(3));
        card.style.setProperty('--d', clamp(n - done, 0, 4).toFixed(3));
      });
      $('.unlock b', scene).textContent = Math.round(150 ** (done / swipes) - 1); // slow at first, then faster
      scene.classList.toggle('open', p > 0.72);
      scene.classList.toggle('won', p > 0.8);
    };

    // --- Flying through every command. Each word is painted once and then only scaled, so it stays light. ---
    const deep = $('.deep');
    const sky = make('canvas', '');
    sky.ariaHidden = 'true';
    $('.pin', deep).prepend(sky);
    const air = sky.getContext('2d');
    let stars = [];
    const word = (text) => {
      const c = make('canvas', '');
      const brush = c.getContext('2d');
      const font = '620 60px Inter,"Segoe UI",sans-serif';
      brush.font = font;
      c.width = Math.ceil(brush.measureText(text).width) + 8;
      c.height = 84;
      brush.font = font;
      brush.textBaseline = 'middle';
      brush.fillStyle = '#9bb67a';
      brush.fillText('/', 4, 42);
      brush.fillStyle = '#f5f4ec';
      brush.fillText(text.slice(1), 4 + brush.measureText('/').width, 42);
      return c;
    };
    document.fonts.ready.then(() => {
      // Three steps that never line up spread the words evenly around the middle and over the depth.
      const names = $$('li', deep).map((li) => li.textContent);
      stars = names.map((name, n) => ({ art: word(name), a: ((n * 0.8192) % 1) * 6.2832, r: 0.66 + ((n * 0.671) % 1) * 0.9, z: (n * 0.5497) % 1 }));
      sail();
    });
    let trip = 0;
    let drift = 0;
    let look = [0, 0];
    let gaze = [0, 0];
    const sail = () => {
      const w = sky.clientWidth;
      const h = sky.clientHeight;
      const sharp = Math.min(devicePixelRatio, 1.5);
      if (sky.width !== Math.round(w * sharp) || sky.height !== Math.round(h * sharp)) Object.assign(sky, { width: Math.round(w * sharp), height: Math.round(h * sharp) });
      air.setTransform(sharp, 0, 0, sharp, 0, 0);
      air.clearRect(0, 0, w, h);
      look = look.map((v, n) => v + (gaze[n] - v) * 0.06);
      const unit = Math.min(w * 0.62, h);
      const list = stars.map((s) => ({ s, z: (((s.z - trip * 1.9 - drift) % 1) + 1) % 1 })).sort((a, b) => b.z - a.z);
      for (const { s, z } of list) {
        const deepness = 0.1 + z * 1.5;
        const zoom = 0.42 / deepness;
        const x = w / 2 + (Math.cos(s.a) * s.r * Math.max(w * 0.62, unit) - look[0] * 90) * zoom;
        const y = h * 0.5 + (Math.sin(s.a) * s.r * h * 0.62 - look[1] * 60) * zoom;
        const seen = smooth(part(z, 1, 0.45)) * smooth(part(z, 0, 0.07));
        if (seen < 0.01) continue;
        const size = (Math.max(unit, 480) / 900) * zoom * 0.95;
        const [sw, sh] = [s.art.width * size, s.art.height * size];
        if (x + sw / 2 < 0 || x - sw / 2 > w || y + sh < 0 || y - sh > h) continue;
        // Far words behind the headline stay faint, so it can be read.
        const behind = 1 - 0.85 * smooth(part(Math.hypot((x - w / 2) / (w * 0.42), (y - h / 2) / (h * 0.2)), 1.15, 0.7));
        air.globalAlpha = seen * behind;
        air.drawImage(s.art, x - sw / 2, y - sh / 2, sw, sh);
      }
      air.globalAlpha = 1;
    };
    if (matchMedia('(hover: hover)').matches) deep.addEventListener('pointermove', (e) => (gaze = [(e.clientX / innerWidth - 0.5) * 2, (e.clientY / innerHeight - 0.5) * 2]), { passive: true });
    let sailing = 0;
    let before = 0;
    const voyage = (now) => {
      drift += Math.min(60, now - before) * 0.000022;
      before = now;
      sail();
      sailing = playing.has(deep) && !root.classList.contains('paused') ? requestAnimationFrame(voyage) : 0;
    };

    // --- The price falls to zero, and the locks open ---
    const zero = $('.zero');
    zero.ariaLabel = zero.textContent;
    zero.innerHTML = '<span>$99</span>';
    const price = $('span', zero);
    let falling = 0;
    new IntersectionObserver(([box]) => {
      if (!box.isIntersecting) {
        cancelAnimationFrame(falling);
        falling = 0;
        price.className = '';
        price.textContent = '$99';
      } else if (box.intersectionRatio >= 0.5 && !falling) {
        const from = performance.now();
        const fall = (now) => {
          const t = clamp((now - from) / 1500);
          price.textContent = `$${Math.round(99 * (1 - t) ** 2.4)}`;
          if (t < 1) falling = requestAnimationFrame(fall);
          else price.className = 'land';
        };
        falling = requestAnimationFrame(fall);
      }
    }, { threshold: [0, 0.5] }).observe(zero);

    // --- Scenes that stay in place while you scroll through them ---
    const scenes = new Map([[talk, steps], [$('.trust'), trust], [deep, (_, p) => {
      trip = p;
      if (!sailing) sail();
    }]]);
    const pins = $$('[data-pin]').map((el) => ({ el, last: -1, run: scenes.get(el) ?? ((_, p) => {
      hero = p;
      draw();
    }) }));

    // --- The art moves: a short silent clip fades in over each picture and plays while it is on screen ---
    const films = navigator.connection?.saveData ? [] : $$('[data-film]');
    const acts = $$('.act');
    const playing = new Set();
    const hush = make('button', 'hush');
    hush.type = 'button';
    hush.ariaLabel = 'Pause all motion';
    document.body.append(hush);
    const roll = (film) => {
      if (film === deep) {
        if (!sailing && playing.has(deep) && !root.classList.contains('paused')) before = performance.now(), sailing = requestAnimationFrame(voyage);
        return;
      }
      if (acts.includes(film)) return void film.classList.toggle('live', playing.has(film));
      const clip = $('video', film);
      if (!playing.has(film) || root.classList.contains('paused')) clip?.pause();
      else clip?.play().catch(() => {}); // the picture stays when the browser wants no motion
    };
    const near = new IntersectionObserver((list) => {
      for (const { isIntersecting, target } of list) {
        if (!isIntersecting) continue;
        near.unobserve(target);
        const clip = document.createElement('video');
        clip.muted = clip.loop = clip.playsInline = clip.disablePictureInPicture = true;
        clip.preload = 'auto';
        clip.ariaHidden = 'true';
        clip.tabIndex = -1;
        clip.addEventListener('loadeddata', () => target.classList.add('on'), { once: true });
        clip.src = `art/${target.dataset.film}.mp4`;
        target.append(clip);
        roll(target);
      }
    }, { rootMargin: '120% 0px' });
    const seen = new IntersectionObserver((list) => {
      for (const { isIntersecting, intersectionRatio, target } of list) {
        if (intersectionRatio >= (target === deep ? 0.02 : 0.35)) playing.add(target);
        else if (!isIntersecting && playing.delete(target)) {
          const clip = $('video', target);
          if (clip) clip.currentTime = 0;
        }
        roll(target);
      }
      hush.classList.toggle('show', playing.size > 0);
    }, { threshold: [0, 0.02, 0.35] });
    films.forEach((film) => (near.observe(film), seen.observe(film)));
    seen.observe(deep);
    acts.forEach((act) => seen.observe(act)); // these are drawn with CSS, which starts them with the class "live"
    hush.addEventListener('click', () => {
      const off = root.classList.toggle('paused');
      hush.ariaLabel = off ? 'Play all motion' : 'Pause all motion';
      [...films, deep].forEach(roll);
    });

    const bar = $('.top');
    const pale = $$('.pale');
    const lastCtx = last.getContext('2d');
    let waiting = false;
    const update = () => {
      waiting = false;
      const tall = innerHeight;
      for (const pin of pins) {
        const box = pin.el.getBoundingClientRect();
        const p = clamp(-box.top / Math.max(1, box.height - tall));
        if (p === pin.last) continue;
        const fresh = pin.last === -1;
        pin.last = p;
        pin.el.style.setProperty('--p', p.toFixed(4));
        pin.run(pin.el, p, fresh);
      }
      bar.classList.toggle('light', pale.some((el) => {
        const box = el.getBoundingClientRect();
        return box.top < 30 && box.bottom > 70; // the next section begins 40px higher
      }));
      const box = line.getBoundingClientRect();
      const p = clamp((tall * 0.86 - box.top) / (tall * 0.36 + box.height));
      words.forEach((w, n) => w.style.setProperty('--o', clamp(p * (words.length + 5) - n, 0.17).toFixed(2)));
      const end = turning.parentElement.getBoundingClientRect();
      if (ready && end.top < tall) paint(lastCtx, 24 + smooth(part(end.top, tall, 0)) * 44, 330, 900);
    };
    const ask = () => {
      if (!waiting) requestAnimationFrame(update);
      waiting = true;
    };
    addEventListener('scroll', ask, { passive: true });
    addEventListener('resize', () => {
      pins.forEach((pin) => (pin.last = -1));
      ask();
    });
    update();
    document.fonts.ready.then(() => {
      pins.forEach((pin) => (pin.last = -1));
      ask();
    });
  }
}
