/*
 * Pixora reels — the TikTok-style layer.
 *
 * Loaded after app.js and relies on its globals (setView, postAction, showToast, openStudio …).
 * Exposes window.PixoraReels, which app.js calls into (loadFeed, openViewer, makeGrid, sharePost …).
 *
 * Design notes
 *  - One shared <video> element is moved into whichever reel is active. That keeps iOS happy
 *    (a single decoder, and once the user unmutes, sound stays unlocked for every later reel).
 *  - Likes / saves / follows are optimistic and send the *desired* state, so a double tap can
 *    never turn a like into an unlike.
 *  - All new CSS lives in tiktok.css. Layout-only rules are scoped to `html.tt` (phone / iPad).
 */
(function () {
  "use strict";
  const NS = (window.PixoraReels = {});
  const $ = (selector, root = document) => root.querySelector(selector);

  /* ------------------------------------------------------------------ helpers */
  const ICON = {
    heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>',
    comment: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>',
    bookmark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2z"/></svg>',
    share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 9V5l7 7-7 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11z"/></svg>',
    more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.2v13.6L19.5 12z"/></svg>',
    volume: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9z"/><path class="wave" d="M15.5 8.5a5 5 0 0 1 0 7M18.2 6a8.6 8.6 0 0 1 0 12"/></svg>',
    mute: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9z"/><path class="wave" d="m16 9.5 5 5m0-5-5 5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>',
    link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/></svg>',
    send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 3 3 10.5l7 2.5 2.5 7z"/><path d="m10 13 4-4"/></svg>',
    trash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>'
  };

  function el(tag, className, html) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (html != null) node.innerHTML = html;
    return node;
  }
  function fmtCount(value) {
    const n = Number(value) || 0;
    if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
    if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "K";
    return String(n);
  }
  function timeAgo(value) {
    const seconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
    if (seconds < 60) return "now";
    if (seconds < 3600) return Math.floor(seconds / 60) + "m";
    if (seconds < 86400) return Math.floor(seconds / 3600) + "h";
    if (seconds < 604800) return Math.floor(seconds / 86400) + "d";
    return new Date(value).toLocaleDateString([], { month: "short", day: "numeric" });
  }
  function cssUrl(url) { return 'url("' + String(url).replace(/"/g, "%22").replace(/\\/g, "%5C") + '")'; }
  function posterUrl(post) {
    if (post.resourceType !== "video" || !/\/video\/upload\//.test(post.secureUrl)) return null;
    return post.secureUrl.replace(/\.[a-z0-9]+(\?.*)?$/i, ".jpg");
  }
  function soundOn() { try { return sparksSoundEnabled(); } catch (e) { return true; } }
  function toast(message) { try { showToast(message); } catch (e) { /* toast not ready */ } }

  /* Keep fixed UI (sheets, message thread) glued to the visual viewport so the iOS keyboard never hides inputs. */
  function syncViewport() {
    const vv = window.visualViewport, root = document.documentElement.style;
    root.setProperty("--vvh", (vv ? vv.height : window.innerHeight) + "px");
    root.setProperty("--vvo", (vv ? vv.offsetTop : 0) + "px");
  }
  syncViewport();
  window.addEventListener("resize", syncViewport);
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncViewport);
    window.visualViewport.addEventListener("scroll", syncViewport);
  }

  /* ------------------------------------------------------------ shared player */
  let player = null, playerReel = null, scrubbing = false, wasPlayingBeforeHide = false;

  function getPlayer() {
    if (player) return player;
    const v = document.createElement("video");
    v.className = "tt-media tt-player";
    v.loop = true;
    v.playsInline = true;
    v.setAttribute("playsinline", "");
    v.setAttribute("webkit-playsinline", "");
    v.setAttribute("x-webkit-airplay", "deny");
    v.disablePictureInPicture = true;
    v.preload = "auto";
    v.addEventListener("loadedmetadata", () => {
      if (v.videoWidth && v.videoHeight) v.dataset.fit = v.videoWidth / v.videoHeight <= 0.8 ? "cover" : "contain";
    });
    v.addEventListener("playing", () => {
      if (!playerReel) return;
      playerReel.root.classList.remove("is-loading", "is-paused", "has-error");
      playerReel.root.classList.add("is-playing");
    });
    v.addEventListener("waiting", () => { if (playerReel) playerReel.root.classList.add("is-loading"); });
    v.addEventListener("canplay", () => { if (playerReel) playerReel.root.classList.remove("is-loading"); });
    v.addEventListener("timeupdate", () => {
      if (playerReel && !scrubbing && v.duration) playerReel.progressFill.style.width = (v.currentTime / v.duration) * 100 + "%";
    });
    v.addEventListener("error", () => {
      if (!playerReel) return;
      playerReel.root.classList.remove("is-loading", "is-playing");
      playerReel.root.classList.add("has-error");
    });
    v.addEventListener("volumechange", syncMuteButtons);
    player = v;
    return v;
  }
  function syncMuteButtons() {
    const muted = !player || player.muted;
    document.querySelectorAll(".tt-mute").forEach(button => {
      button.innerHTML = muted ? ICON.mute : ICON.volume;
      button.setAttribute("aria-label", muted ? "Turn sound on" : "Turn sound off");
    });
    if (!muted) hideSoundHint();
  }
  function showSoundHint() {
    if ($("#ttSoundHint")) return;
    const hint = el("button", "tt-sound-hint");
    hint.id = "ttSoundHint";
    hint.type = "button";
    hint.innerHTML = ICON.mute + "<span>Tap for sound</span>";
    hint.addEventListener("click", () => toggleMute());
    document.body.append(hint);
  }
  function hideSoundHint() { const hint = $("#ttSoundHint"); if (hint) hint.remove(); }
  function toggleMute() {
    const v = getPlayer();
    v.muted = !v.muted;
    try { setSparksSoundEnabled(!v.muted); } catch (e) { /* storage unavailable */ }
    if (!v.muted && v.paused && playerReel && !playerReel.root.classList.contains("is-paused")) v.play().catch(() => {});
    syncMuteButtons();
  }

  function startVideo(reel) {
    const v = getPlayer();
    playerReel = reel;
    reel.stage.insertBefore(v, reel.gradient);
    if (v.dataset.postId !== reel.post.id) {
      v.pause();
      v.dataset.postId = reel.post.id;
      v.dataset.fit = "";
      v.src = reel.post.secureUrl;
      v.load();
    }
    v.muted = !soundOn();
    reel.root.classList.remove("is-paused", "has-error");
    reel.root.classList.add("is-loading");
    syncMuteButtons();
    const attempt = v.play();
    if (attempt && attempt.catch) {
      attempt.catch(error => {
        if (playerReel !== reel) return;
        if (error && error.name === "NotAllowedError" && !v.muted) {
          // Autoplay with sound was refused — start muted and offer a one-tap unmute.
          v.muted = true;
          v.play().then(showSoundHint).catch(() => reel.root.classList.add("is-paused"));
        } else if (error && error.name === "NotAllowedError") {
          reel.root.classList.add("is-paused");
        } else if (error && error.name !== "AbortError") {
          reel.root.classList.add("has-error");
        }
        syncMuteButtons();
      });
    }
    if (v.muted && soundOn()) showSoundHint();
  }
  function togglePlayback(reel) {
    const v = getPlayer();
    if (playerReel !== reel) return;
    if (v.paused) {
      reel.root.classList.remove("is-paused");
      v.play().catch(() => reel.root.classList.add("is-paused"));
    } else {
      v.pause();
      reel.root.classList.add("is-paused");
    }
  }
  function releasePlayer(reel) {
    if (!player || playerReel !== reel) return;
    player.pause();
    if (player.parentNode) player.parentNode.removeChild(player);
    playerReel = null;
  }
  document.addEventListener("visibilitychange", () => {
    if (!player || !playerReel) return;
    if (document.hidden) { wasPlayingBeforeHide = !player.paused; player.pause(); }
    else if (wasPlayingBeforeHide && !playerReel.root.classList.contains("is-paused")) player.play().catch(() => {});
  });

  /* ------------------------------------------------------- engagement actions */
  async function setLike(reel, want) {
    const post = reel.post;
    if (post._likeBusy || post.liked === want) return;
    const before = { liked: post.liked, count: post.likeCount };
    post.liked = want;
    post.likeCount = Math.max(0, (post.likeCount || 0) + (want ? 1 : -1));
    reel.sync();
    post._likeBusy = true;
    try {
      const data = await postAction("/api/posts/" + post.id + "/like", { liked: want });
      post.liked = data.liked;
      post.likeCount = data.likeCount;
    } catch (error) {
      post.liked = before.liked;
      post.likeCount = before.count;
      toast(error.message);
    } finally {
      post._likeBusy = false;
      reel.sync();
    }
  }
  async function setSave(reel, want) {
    const post = reel.post;
    if (post._saveBusy) return;
    const before = { saved: post.saved, count: post.saveCount };
    post.saved = want;
    post.saveCount = Math.max(0, (post.saveCount || 0) + (want ? 1 : -1));
    reel.sync();
    post._saveBusy = true;
    try {
      const data = await postAction("/api/posts/" + post.id + "/save", { saved: want });
      post.saved = data.saved;
      post.saveCount = data.saveCount;
      toast(data.saved ? "Added to your saved moments" : "Removed from saved");
    } catch (error) {
      post.saved = before.saved;
      post.saveCount = before.count;
      toast(error.message);
    } finally {
      post._saveBusy = false;
      reel.sync();
    }
  }
  async function followFromRail(reel) {
    const username = reel.post.username;
    reel.feed.setFollowing(username, true);
    try {
      const data = await postAction("/api/users/" + encodeURIComponent(username) + "/follow", { follow: true });
      reel.feed.setFollowing(username, !!data.following);
      if (data.following) toast("Following @" + username);
    } catch (error) {
      reel.feed.setFollowing(username, false);
      toast(error.message);
    }
  }
  NS.sharePost = async function (post, onCount) {
    const url = location.origin + "/?post=" + post.id;
    let shared = false;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Pixora", text: post.caption ? post.caption.slice(0, 100) : "Check this out on Pixora", url });
        shared = true;
      } else {
        await navigator.clipboard.writeText(url);
        toast("Link copied");
        shared = true;
      }
    } catch (error) {
      if (error && error.name === "AbortError") return;
      try { await navigator.clipboard.writeText(url); toast("Link copied"); shared = true; }
      catch (e) { toast("Couldn't share this post."); }
    }
    if (!shared) return;
    try {
      const data = await postAction("/api/posts/" + post.id + "/share");
      post.shareCount = data.shareCount;
      if (onCount) onCount(data.shareCount);
    } catch (e) { /* share count is best-effort */ }
  };

  /* ------------------------------------------------------------------- sheets */
  let currentSheet = null;
  function openSheet(options) {
    if (currentSheet) currentSheet.close(true);
    const layer = el("div", "tt-sheet-layer");
    const backdrop = el("div", "tt-sheet-backdrop");
    const sheet = el("div", "tt-sheet " + (options.className || ""));
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-modal", "true");
    const head = el("div", "tt-sheet-head");
    head.append(el("span", "tt-grab"));
    const title = el("h3", "tt-sheet-title");
    title.textContent = options.title || "";
    const closeButton = el("button", "tt-sheet-close", ICON.close);
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Close");
    head.append(title, closeButton);
    const body = el("div", "tt-sheet-body");
    const foot = el("div", "tt-sheet-foot");
    sheet.append(head, body, foot);
    layer.append(backdrop, sheet);
    document.body.append(layer);
    document.body.classList.add("tt-sheet-open");
    requestAnimationFrame(() => layer.classList.add("open"));
    let closed = false;
    const onKey = event => { if (event.key === "Escape") api.close(); };
    const api = {
      body, foot, sheet,
      setTitle(text) { title.textContent = text; },
      close(immediate) {
        if (closed) return;
        closed = true;
        document.removeEventListener("keydown", onKey);
        document.body.classList.remove("tt-sheet-open");
        if (currentSheet === api) currentSheet = null;
        if (immediate) layer.remove();
        else { layer.classList.remove("open"); setTimeout(() => layer.remove(), 220); }
      }
    };
    backdrop.addEventListener("click", () => api.close());
    closeButton.addEventListener("click", () => api.close());
    document.addEventListener("keydown", onKey);
    // Drag the header down to dismiss.
    let startY = null, dy = 0;
    head.addEventListener("touchstart", event => { startY = event.touches[0].clientY; dy = 0; sheet.style.transition = "none"; }, { passive: true });
    head.addEventListener("touchmove", event => {
      if (startY == null) return;
      dy = Math.max(0, event.touches[0].clientY - startY);
      sheet.style.transform = "translateY(" + dy + "px)";
    }, { passive: true });
    head.addEventListener("touchend", () => {
      if (startY == null) return;
      sheet.style.transition = "";
      sheet.style.transform = "";
      if (dy > 90) api.close();
      startY = null;
    });
    currentSheet = api;
    return api;
  }

  function openComments(post, onCount) {
    const sheet = openSheet({ title: fmtCount(post.commentCount) + " comments", className: "tt-comments" });
    const list = el("div", "tt-comment-list");
    sheet.body.append(list);
    const form = el("form", "tt-comment-form");
    const input = el("input");
    input.type = "text";
    input.maxLength = 1000;
    input.placeholder = "Add comment…";
    input.setAttribute("aria-label", "Add a comment");
    input.autocomplete = "off";
    input.enterKeyHint = "send";
    const send = el("button");
    send.type = "submit";
    send.textContent = "Post";
    send.disabled = true;
    form.append(input, send);
    sheet.foot.append(form);
    input.addEventListener("input", () => { send.disabled = !input.value.trim(); });

    const addRow = comment => {
      const row = el("div", "tt-comment");
      const avatar = el("span", "avatar");
      setAvatarElement(avatar, null, comment.displayName, comment.username);
      const copy = el("div", "tt-comment-copy");
      const name = el("b");
      name.textContent = "@" + comment.username;
      const time = el("small");
      time.textContent = timeAgo(comment.createdAt);
      const text = el("p");
      text.textContent = comment.body;
      copy.append(el("div", "tt-comment-meta"), text);
      copy.firstChild.append(name, time);
      row.append(avatar, copy);
      list.append(row);
    };
    const note = text => { const p = el("p", "tt-comment-empty"); p.textContent = text; list.replaceChildren(p); };
    note("Loading comments…");
    fetch("/api/posts/" + post.id + "/comments", { credentials: "same-origin", cache: "no-store" })
      .then(response => response.json().then(data => ({ ok: response.ok, data })))
      .then(({ ok, data }) => {
        if (!ok) throw new Error(data.error || "Comments unavailable.");
        list.replaceChildren();
        if (!data.comments.length) note("No comments yet. Start the conversation.");
        else data.comments.forEach(addRow);
        list.scrollTop = list.scrollHeight;
      })
      .catch(error => note(error.message));

    form.addEventListener("submit", async event => {
      event.preventDefault();
      const body = input.value.trim();
      if (!body) return;
      send.disabled = true;
      try {
        const data = await postAction("/api/posts/" + post.id + "/comments", { body });
        if (list.querySelector(".tt-comment-empty")) list.replaceChildren();
        addRow(data.comment);
        input.value = "";
        post.commentCount = (post.commentCount || 0) + 1;
        sheet.setTitle(fmtCount(post.commentCount) + " comments");
        if (onCount) onCount(post.commentCount);
        list.scrollTop = list.scrollHeight;
      } catch (error) { toast(error.message); send.disabled = false; }
    });
  }

  async function messagePoster(post) {
    try {
      const result = await postAction("/api/conversations", { username: post.username });
      setView("messages", String(result.conversationId));
    } catch (error) { toast(error.message); }
  }

  function openMore(reel) {
    const post = reel.post;
    const sheet = openSheet({ title: "", className: "tt-actions" });
    const add = (icon, label, handler, danger) => {
      const button = el("button", "tt-action" + (danger ? " danger" : ""), icon);
      button.type = "button";
      const text = el("span");
      text.textContent = label;
      button.append(text);
      button.addEventListener("click", () => { sheet.close(); handler(); });
      sheet.body.append(button);
    };
    if (!post.isOwner) {
      add(ICON.send, "Message @" + post.username, () => messagePoster(post));
    }
    add(ICON.link, "Copy link", async () => {
      try { await navigator.clipboard.writeText(location.origin + "/?post=" + post.id); toast("Link copied"); }
      catch (e) { toast("Couldn't copy the link."); }
    });
    if (post.isOwner) {
      add(ICON.trash, "Delete", async () => {
        if (!window.confirm("Delete this " + (post.contentType === "spark" ? "Spark" : "post") + "? This permanently removes it from Pixora.")) return;
        try {
          const response = await fetch("/api/posts/" + encodeURIComponent(post.id), { method: "DELETE", credentials: "same-origin", headers: { Accept: "application/json" } });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || "Could not delete content.");
          reel.feed.remove(reel);
          toast("Deleted");
        } catch (error) { toast(error.message); }
      }, true);
    }
    const cancel = el("button", "tt-action cancel");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => sheet.close());
    sheet.foot.append(cancel);
  }

  /* -------------------------------------------------------------- one reel */
  function railButton(kind, icon, label) {
    const button = el("button", "tt-rail-btn tt-rail-" + kind);
    button.type = "button";
    button.setAttribute("aria-label", label);
    const glyph = el("span", "tt-rail-icon", icon);
    const count = el("span", "tt-rail-count");
    button.append(glyph, count);
    return { button, count };
  }

  function buildReel(post, feed) {
    const isVideo = post.resourceType === "video";
    const root = el("section", "tt-reel");
    root.dataset.postId = post.id;
    const stage = el("div", "tt-stage");
    const reel = { post, feed, root, stage, isVideo };

    if (isVideo) {
      const url = posterUrl(post);
      if (url) {
        const poster = el("img", "tt-poster");
        poster.alt = "";
        poster.decoding = "async";
        poster.addEventListener("error", () => poster.remove());
        poster.src = url;
        stage.append(poster);
      }
    } else {
      const blur = el("div", "tt-blur");
      blur.style.backgroundImage = cssUrl(post.secureUrl);
      const image = el("img", "tt-media tt-photo");
      image.alt = post.caption || "Pixora post";
      image.decoding = "async";
      image.draggable = false;
      image.addEventListener("load", () => { image.dataset.fit = image.naturalWidth / image.naturalHeight <= 0.8 ? "cover" : "contain"; });
      image.src = post.secureUrl;
      stage.append(blur, image);
    }

    reel.gradient = el("div", "tt-gradient");
    stage.append(reel.gradient);
    if (post.overlayText) {
      const overlay = el("div", "tt-overlay-text");
      overlay.textContent = post.overlayText;
      stage.append(overlay);
    }

    // Tap layer: single tap = play/pause (video), double tap = like.
    const tap = el("div", "tt-tap");
    let lastTap = 0, lastX = 0, lastY = 0, singleTimer = null;
    tap.addEventListener("click", event => {
      const now = Date.now();
      if (now - lastTap < 300 && Math.hypot(event.clientX - lastX, event.clientY - lastY) < 60) {
        clearTimeout(singleTimer);
        lastTap = 0;
        burst(stage, event);
        setLike(reel, true);
        return;
      }
      lastTap = now; lastX = event.clientX; lastY = event.clientY;
      if (isVideo) singleTimer = setTimeout(() => togglePlayback(reel), 270);
    });
    stage.append(tap);

    reel.pausedIcon = el("div", "tt-paused", ICON.play);
    reel.spinner = el("div", "tt-spinner");
    const errorBox = el("div", "tt-error");
    const errorText = el("p");
    errorText.textContent = "Couldn't play this video.";
    const retry = el("button");
    retry.type = "button";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => { if (playerReel === reel && player) { player.dataset.postId = ""; } feed.reactivate(reel); });
    errorBox.append(errorText, retry);
    stage.append(reel.pausedIcon, reel.spinner, errorBox);

    // Bottom-left info
    const info = el("div", "tt-info");
    const userRow = el("div", "tt-user");
    const name = el("button", "tt-username");
    name.type = "button";
    name.textContent = "@" + post.username;
    name.addEventListener("click", () => openUserProfile(post.username));
    const time = el("span", "tt-time");
    time.textContent = "· " + timeAgo(post.createdAt);
    userRow.append(name, time);
    info.append(userRow);
    if (post.caption) {
      const caption = el("p", "tt-caption");
      caption.textContent = post.caption;
      caption.addEventListener("click", () => caption.classList.toggle("expanded"));
      info.append(caption);
    }
    stage.append(info);

    // Sound toggle + progress (video only)
    if (isVideo) {
      const mute = el("button", "tt-mute", ICON.mute);
      mute.type = "button";
      mute.addEventListener("click", event => { event.stopPropagation(); toggleMute(); });
      stage.append(mute);
      const progress = el("div", "tt-progress");
      reel.progressFill = el("i");
      progress.append(reel.progressFill);
      const hit = el("div", "tt-progress-hit");
      hit.append(progress);
      const seek = event => {
        if (!player || playerReel !== reel || !player.duration) return;
        const box = hit.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
        player.currentTime = ratio * player.duration;
        reel.progressFill.style.width = ratio * 100 + "%";
      };
      hit.addEventListener("pointerdown", event => { scrubbing = true; hit.classList.add("active"); hit.setPointerCapture(event.pointerId); seek(event); });
      hit.addEventListener("pointermove", event => { if (scrubbing) seek(event); });
      const endScrub = () => { scrubbing = false; hit.classList.remove("active"); };
      hit.addEventListener("pointerup", endScrub);
      hit.addEventListener("pointercancel", endScrub);
      stage.append(hit);
    } else {
      reel.progressFill = el("i");
    }
    root.append(stage);
    if (post.isOwner) root.classList.add("is-own");
    else {
      const bar = el("div", "tt-msgbar");
      const messageButton = el("button", "tt-msgbtn", ICON.send);
      messageButton.type = "button";
      messageButton.append(document.createTextNode("Message @" + post.username));
      messageButton.addEventListener("click", () => messagePoster(post));
      bar.append(messageButton);
      root.append(bar);
    }

    // Right rail
    const rail = el("div", "tt-rail");
    const avatarButton = el("button", "tt-rail-avatar");
    avatarButton.type = "button";
    avatarButton.setAttribute("aria-label", "Open @" + post.username + " profile");
    const avatar = el("span", "avatar");
    setAvatarElement(avatar, post.avatarUrl, post.displayName, post.username);
    avatarButton.append(avatar);
    avatarButton.addEventListener("click", () => openUserProfile(post.username));
    const badge = el("button", "tt-follow-badge", ICON.plus);
    badge.type = "button";
    badge.setAttribute("aria-label", "Follow @" + post.username);
    badge.addEventListener("click", event => { event.stopPropagation(); followFromRail(reel); });
    const avatarWrap = el("div", "tt-rail-avatar-wrap");
    avatarWrap.append(avatarButton, badge);

    const like = railButton("like", ICON.heart, "Like");
    const comment = railButton("comment", ICON.comment, "Comments");
    const save = railButton("save", ICON.bookmark, "Save");
    const share = railButton("share", ICON.share, "Share");
    const more = railButton("more", ICON.more, "More options");
    like.button.addEventListener("click", () => { setLike(reel, !post.liked); });
    comment.button.addEventListener("click", () => openComments(post, () => reel.sync()));
    save.button.addEventListener("click", () => setSave(reel, !post.saved));
    share.button.addEventListener("click", () => NS.sharePost(post, () => reel.sync()));
    more.button.addEventListener("click", () => openMore(reel));
    rail.append(avatarWrap, like.button, comment.button, save.button, share.button, more.button);
    root.append(rail);

    reel.sync = function () {
      like.button.classList.toggle("is-active", !!post.liked);
      like.button.setAttribute("aria-pressed", String(!!post.liked));
      like.count.textContent = fmtCount(post.likeCount);
      comment.count.textContent = fmtCount(post.commentCount);
      save.button.classList.toggle("is-active", !!post.saved);
      save.button.setAttribute("aria-pressed", String(!!post.saved));
      save.count.textContent = fmtCount(post.saveCount);
      share.count.textContent = fmtCount(post.shareCount);
      badge.classList.toggle("hidden", !!(post.isOwner || post.following));
    };
    reel.sync();
    return reel;
  }

  function burst(stage, event) {
    const box = stage.getBoundingClientRect();
    const heart = el("span", "tt-burst", ICON.heart);
    heart.style.left = event.clientX - box.left + "px";
    heart.style.top = event.clientY - box.top + "px";
    heart.style.setProperty("--tilt", (Math.random() * 30 - 15).toFixed(1) + "deg");
    stage.append(heart);
    setTimeout(() => heart.remove(), 900);
  }

  /* ----------------------------------------------------------------- the feed */
  let overlayCount = 0;

  function createFeed(container, options) {
    const reels = [];
    const byNode = new Map();
    const ratios = new Map();
    const seen = new Set();
    let active = null, activeTimer = null, loading = false, done = !options.fetchMore, destroyed = false;
    let suspendDepth = overlayCount > 0 ? 1 : 0, resumeTarget = null, endReel = null;

    container.classList.add("tt-reel-col");

    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => ratios.set(entry.target, entry.isIntersecting ? entry.intersectionRatio : 0));
      pick();
    }, { root: container, threshold: [0, 0.25, 0.5, 0.6, 0.75, 0.9, 1] });

    function pick() {
      if (destroyed || suspendDepth > 0) return;
      let best = null, bestRatio = 0;
      ratios.forEach((ratio, node) => { if (ratio > bestRatio) { bestRatio = ratio; best = node; } });
      if (!best || bestRatio < 0.6) return;
      const reel = byNode.get(best);
      if (!reel) return;
      if (reel === active) { clearTimeout(activeTimer); return; }
      clearTimeout(activeTimer);
      activeTimer = setTimeout(() => { if (!destroyed && suspendDepth === 0) activate(reel); }, active ? 110 : 0);
    }

    function activate(reel) {
      if (active === reel) return;
      if (active) deactivate(active);
      active = reel;
      reel.root.classList.add("is-active");
      if (reel.isVideo) startVideo(reel);
      const index = reels.indexOf(reel);
      const next = reels[index + 1];
      if (next) {
        const url = next.isVideo ? posterUrl(next.post) : null;
        if (url) { const warm = new Image(); warm.src = url; }
      }
      if (index >= reels.length - 3) loadMore();
    }
    function deactivate(reel) {
      reel.root.classList.remove("is-active", "is-playing", "is-paused", "is-loading", "has-error");
      if (reel.progressFill) reel.progressFill.style.width = "0%";
      if (reel.isVideo) releasePlayer(reel);
    }

    function add(post) {
      if (seen.has(post.id)) return null;
      seen.add(post.id);
      const reel = buildReel(post, api);
      reels.push(reel);
      byNode.set(reel.root, reel);
      if (endReel) container.insertBefore(reel.root, endReel); else container.append(reel.root);
      observer.observe(reel.root);
      return reel;
    }

    async function loadMore() {
      if (loading || done || destroyed || !options.fetchMore) return;
      loading = true;
      try {
        const lastId = reels.length ? reels[reels.length - 1].post.id : null;
        const more = await options.fetchMore(lastId);
        if (destroyed) return;
        const fresh = (more || []).filter(post => !seen.has(post.id));
        if (!fresh.length) { done = true; showEnd(); }
        else fresh.forEach(add);
      } catch (error) { /* try again on the next scroll */ }
      finally { loading = false; }
    }
    function showEnd() {
      if (endReel || !options.showEnd) return;
      endReel = el("section", "tt-reel tt-end");
      const box = el("div", "tt-end-box");
      box.innerHTML = '<span class="tt-end-mark">\u2713</span><h3>You\u2019re all caught up</h3><p>You\u2019ve seen the latest on Pixora.</p>';
      const top = el("button");
      top.type = "button";
      top.textContent = "Back to top";
      top.addEventListener("click", () => { if (reels[0]) reels[0].root.scrollIntoView({ behavior: "smooth", block: "start" }); });
      box.append(top);
      endReel.append(box);
      container.append(endReel);
    }

    const api = {
      reels,
      setFollowing(username, value) {
        reels.forEach(reel => { if (reel.post.username === username) { reel.post.following = value; reel.sync(); } });
      },
      reactivate(reel) { if (active === reel) { deactivate(reel); active = null; } activate(reel); },
      remove(reel) {
        const index = reels.indexOf(reel);
        if (index < 0) return;
        if (active === reel) { deactivate(reel); active = null; }
        observer.unobserve(reel.root);
        ratios.delete(reel.root);
        byNode.delete(reel.root);
        reels.splice(index, 1);
        reel.root.remove();
        if (!reels.length) { if (options.onEmpty) options.onEmpty(); return; }
        const neighbour = reels[Math.min(index, reels.length - 1)];
        neighbour.root.scrollIntoView({ block: "start" });
      },
      next() { const i = reels.indexOf(active); if (reels[i + 1]) reels[i + 1].root.scrollIntoView({ behavior: "smooth", block: "start" }); },
      prev() { const i = reels.indexOf(active); if (i > 0) reels[i - 1].root.scrollIntoView({ behavior: "smooth", block: "start" }); },
      togglePlay() { if (active && active.isVideo) togglePlayback(active); },
      suspend() {
        suspendDepth += 1;
        if (suspendDepth !== 1) return;
        clearTimeout(activeTimer);
        resumeTarget = active;
        if (active) { deactivate(active); active = null; }
      },
      resume() {
        if (destroyed) return;
        suspendDepth = Math.max(0, suspendDepth - 1);
        if (suspendDepth !== 0) return;
        const target = resumeTarget;
        resumeTarget = null;
        if (target && reels.includes(target)) activate(target); else pick();
      },
      destroy() {
        destroyed = true;
        clearTimeout(activeTimer);
        observer.disconnect();
        if (active) { deactivate(active); active = null; }
        if (player) { player.removeAttribute("src"); player.dataset.postId = ""; try { player.load(); } catch (e) { /* ignore */ } }
        container.replaceChildren();
        container.classList.remove("tt-reel-col");
      }
    };

    (options.posts || []).forEach(add);
    if (options.startIndex > 0 && reels[options.startIndex]) {
      requestAnimationFrame(() => reels[options.startIndex].root.scrollIntoView({ block: "start" }));
    }
    return api;
  }

  /* ------------------------------------------------- main feed (Home / Following / Sparks) */
  let mainFeed = null, viewerFeed = null, viewerPushed = false, loadSequence = 0;
  const FEED_TYPES = { home: "all", following: "following", sparks: "spark" };

  function currentFeed() { return viewerFeed || mainFeed; }

  function pageUrl(type, before) {
    return "/api/posts?type=" + encodeURIComponent(type) + "&limit=12" + (before ? "&before=" + encodeURIComponent(before) : "");
  }
  async function fetchPage(type, before) {
    const response = await fetch(pageUrl(type, before), { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || (response.status === 401 ? "Sign in to view Pixora posts." : "Posts couldn't be loaded."));
    const posts = data.posts || [];
    return type === "spark" ? posts.filter(post => post.resourceType === "video") : posts;
  }
  function statusScreen(kind, title, copy, actionLabel, action) {
    const box = el("div", "tt-status tt-status-" + kind);
    const heading = el("h2");
    heading.textContent = title;
    const text = el("p");
    text.textContent = copy;
    box.append(heading, text);
    if (actionLabel) {
      const button = el("button");
      button.type = "button";
      button.textContent = actionLabel;
      button.addEventListener("click", action);
      box.append(button);
    }
    return box;
  }

  NS.destroyFeed = function () {
    loadSequence += 1;
    if (mainFeed) { mainFeed.destroy(); mainFeed = null; }
    hideSoundHint();
  };

  NS.loadFeed = async function (view) {
    const type = FEED_TYPES[view] || "all";
    const container = document.getElementById("feedColumn");
    NS.destroyFeed();
    const sequence = loadSequence;
    container.className = "feed-column tt-reel-col";
    container.replaceChildren(el("div", "tt-skeleton", '<div class="tt-spinner big"></div>'));
    const stale = () => sequence !== loadSequence || activeView !== view;
    try {
      const first = await fetchPage(type, null);
      if (stale()) return;
      container.replaceChildren();
      if (!first.length) {
        const empty = type === "following"
          ? statusScreen("empty", "Your Following feed is empty", "Follow people to see their posts and Sparks here.", "Find people", () => { pendingExploreFocus = true; setView("explore"); })
          : type === "spark"
            ? statusScreen("empty", "No Sparks yet", "Publish a short video as a Spark and it will show up here.", "Create a Spark", () => openStudio("spark"))
            : statusScreen("empty", "Your feed starts here", "Be the first to share a moment on Pixora.", "Create", () => openStudio("post"));
        container.append(empty);
        return;
      }
      mainFeed = createFeed(container, {
        posts: first,
        showEnd: true,
        fetchMore: lastId => fetchPage(type, lastId)
      });
    } catch (error) {
      if (stale()) return;
      container.replaceChildren(statusScreen("error", "Couldn\u2019t load Pixora", error.message || "Check your connection and try again.", "Retry", () => NS.loadFeed(view)));
    }
  };

  /* ------------------------------------------------- top bar over the feed */
  NS.setFeedbar = function (view) {
    const bar = $("#ttFeedbar");
    if (!bar) return;
    bar.classList.toggle("hidden", !view);
    bar.querySelectorAll("[data-tt-tab]").forEach(button => {
      const on = button.dataset.ttTab === view;
      button.classList.toggle("active", on);
      button.setAttribute("aria-selected", String(on));
    });
  };
  NS.onStories = function (count) {
    const dot = $("#ttStoriesDot");
    if (dot) dot.classList.toggle("hidden", !count);
  };
  NS.onStoryClosed = function () { if (!viewerFeed && mainFeed && overlayCount === 0) mainFeed.resume(); };
  NS.onOverlay = function (open) {
    overlayCount = Math.max(0, overlayCount + (open ? 1 : -1));
    const feed = currentFeed();
    if (!feed) return;
    if (open) feed.suspend(); else feed.resume();
  };

  /* ------------------------------------------------------------ full-screen viewer */
  NS.openViewer = function (posts, index, options) {
    if (!posts || !posts.length) return;
    options = options || {};
    NS.closeViewer();
    if (mainFeed) mainFeed.suspend();
    const viewer = $("#ttViewer"), column = $("#ttViewerCol");
    viewer.classList.remove("hidden");
    document.body.classList.add("tt-viewer-open");
    column.className = "tt-viewer-col";
    column.replaceChildren();
    viewerFeed = createFeed(column, {
      posts: posts.slice(),
      startIndex: index || 0,
      fetchMore: options.fetchMore || null,
      onEmpty: () => NS.closeViewer()
    });
    try { history.pushState({ pixoraViewer: true }, "", location.href); viewerPushed = true; } catch (e) { viewerPushed = false; }
  };
  NS.closeViewer = function () {
    if (!viewerFeed) return;
    viewerFeed.destroy();
    viewerFeed = null;
    hideSoundHint();
    $("#ttViewer").classList.add("hidden");
    document.body.classList.remove("tt-viewer-open");
    if (mainFeed) mainFeed.resume();
    if (viewerPushed) { viewerPushed = false; try { history.back(); } catch (e) { /* ignore */ } }
  };
  window.addEventListener("popstate", () => {
    if (!viewerFeed) return;
    viewerPushed = false;
    NS.closeViewer();
  });
  NS.openPostById = async function (id) {
    try {
      const response = await fetch("/api/posts/" + encodeURIComponent(id), { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "That post isn\u2019t available.");
      NS.openViewer([data.post], 0);
    } catch (error) { toast(error.message); }
  };

  /* -------------------------------------------------------------------- grids */
  function makeThumb(post) {
    if (post.resourceType !== "video") {
      const image = el("img", "tt-thumb");
      image.loading = "lazy";
      image.decoding = "async";
      image.alt = post.caption || "Pixora post";
      image.src = post.secureUrl;
      return image;
    }
    const url = posterUrl(post);
    const fallback = () => {
      const video = el("video", "tt-thumb");
      video.muted = true;
      video.playsInline = true;
      video.preload = "metadata";
      video.src = post.secureUrl + "#t=0.1";
      return video;
    };
    if (!url) return fallback();
    const image = el("img", "tt-thumb");
    image.loading = "lazy";
    image.decoding = "async";
    image.alt = post.caption || "Pixora video";
    image.addEventListener("error", () => image.replaceWith(fallback()));
    image.src = url;
    return image;
  }
  NS.makeGrid = function (posts, options) {
    const grid = el("div", "tt-grid");
    posts.forEach((post, index) => {
      const tile = el("button", "tt-tile");
      tile.type = "button";
      tile.setAttribute("aria-label", "Open " + (post.resourceType === "video" ? "video" : "photo") + " by @" + post.username);
      tile.append(makeThumb(post));
      const meta = el("span", "tt-tile-meta", post.resourceType === "video" ? ICON.play : ICON.heart);
      const count = el("b");
      count.textContent = fmtCount(post.likeCount);
      meta.append(count);
      tile.append(meta);
      tile.addEventListener("click", () => NS.openViewer(posts, index, options));
      grid.append(tile);
    });
    return grid;
  };

  /* ---------------------------------------------------------------- inbox badge */
  NS.refreshInboxBadge = async function () {
    try {
      const response = await fetch("/api/notifications/unread-count", { credentials: "same-origin", cache: "no-store" });
      if (!response.ok) return;
      const data = await response.json();
      inboxState = { count: data.count || 0, other: data.other || 0 };
      const badge = $("#inboxBadge");
      if (badge) {
        badge.textContent = data.count > 99 ? "99+" : String(data.count);
        badge.classList.toggle("hidden", !data.count);
      }
    } catch (e) { /* offline — keep the last badge */ }
  };

  /* ---------------------------------------------------------------- wiring */
  document.querySelectorAll("[data-tt-tab]").forEach(button => {
    button.addEventListener("click", () => {
      const view = button.dataset.ttTab;
      if (view === activeView) NS.loadFeed(view); else setView(view);
    });
  });
  const searchButton = $("#ttSearchBtn");
  if (searchButton) searchButton.addEventListener("click", () => { pendingExploreFocus = true; setView("explore"); });
  const storiesButton = $("#ttStoriesBtn");
  if (storiesButton) storiesButton.addEventListener("click", () => {
    if (activeStories && activeStories.length) { if (mainFeed) mainFeed.suspend(); openStory(0); }
    else openStudio("story");
  });
  const viewerClose = $("#ttViewerClose");
  if (viewerClose) viewerClose.addEventListener("click", () => NS.closeViewer());

  document.addEventListener("keydown", event => {
    const feed = currentFeed();
    if (!feed || currentSheet) return;
    if (event.target && /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName)) return;
    if (event.key === "ArrowDown" || event.key === "j") { event.preventDefault(); feed.next(); }
    else if (event.key === "ArrowUp" || event.key === "k") { event.preventDefault(); feed.prev(); }
    else if (event.key === " ") { event.preventDefault(); feed.togglePlay(); }
    else if (event.key === "m") toggleMute();
    else if (event.key === "Escape" && viewerFeed) NS.closeViewer();
  });

  NS.afterAccountReady = function () {
    NS.refreshInboxBadge();
    setInterval(() => { if (!document.hidden) NS.refreshInboxBadge(); }, 30000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) NS.refreshInboxBadge(); });
    const id = new URLSearchParams(location.search).get("post");
    if (id && /^\d{1,18}$/.test(id)) {
      try { history.replaceState(null, "", location.pathname); } catch (e) { /* ignore */ }
      NS.openPostById(id);
    }
  };
})();
