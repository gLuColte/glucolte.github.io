---
title: Secret Santa
layout: secret-santa
permalink: /game/SecretSanta
---

<main class="santa">
  <div class="santa-language">
    <select id="santa-language" aria-label="Language" data-i18n="aria-label">
      <option value="en" lang="en">English</option>
      <option value="zh-Hans" lang="zh-Hans">简体中文</option>
      <option value="zh-Hant" lang="zh-Hant">繁體中文</option>
      <option value="ja" lang="ja">日本語</option>
      <option value="ko" lang="ko">한국어</option>
    </select>
  </div>
  <header class="santa-header">
    <span class="santa-gift" aria-hidden="true"><span></span></span>
    <h1 data-i18n>Secret Santa</h1>
    <p data-i18n>Bring a present. Draw a surprise.</p>
  </header>

  <section class="santa-panel" id="lobby" aria-label="Secret Santa lobby" data-i18n="aria-label" tabindex="-1">
    <div class="santa-actions">
      <button type="button" id="create-room" data-i18n>Create a Secret Santa Room</button>
      <button type="button" id="show-join" class="santa-secondary" aria-controls="join-form" aria-expanded="false" data-i18n>Join a Secret Santa Room</button>
    </div>
    <form id="join-form" hidden>
      <label for="join-code" data-i18n>Room code</label>
      <div class="santa-inline">
        <input id="join-code" name="code" required maxlength="12" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="12-character room code" data-i18n="placeholder">
        <button data-i18n>Join room</button>
      </div>
    </form>
    <p class="santa-note" data-i18n>Rooms close 24 hours after creation.</p>
  </section>

  <section class="santa-panel santa-room" id="created-room" aria-label="Room created" data-i18n="aria-label" tabindex="-1" hidden>
    <div class="santa-code-row">
      <div class="santa-code-box">
        <span data-i18n>Room code</span>
        <code id="created-room-code"></code>
      </div>
      <button type="button" class="santa-secondary santa-copy" id="copy-room" aria-label="Copy room invite" data-i18n="text aria-label">Copy</button>
    </div>
    <p class="santa-note" data-i18n>Click Copy and send the invite to your group chat.</p>
    <textarea id="invite-fallback" rows="3" aria-label="Room invite" data-i18n="aria-label" readonly hidden></textarea>
    <hr class="santa-divider">
    <div class="santa-code-row">
      <div class="santa-code-box santa-code-admin">
        <span data-i18n>Admin code</span>
        <code id="created-admin-code"></code>
      </div>
      <button type="button" class="santa-secondary santa-copy" id="copy-admin" aria-label="Copy admin code" data-i18n="text aria-label">Copy</button>
    </div>
    <p class="santa-note" data-i18n>Save the admin code for yourself and keep it private.</p>
    <p class="santa-copy-status" id="copy-status" role="status" hidden></p>
    <button type="button" class="santa-back" id="leave-created" data-i18n>Back to lobby</button>
  </section>

  <section class="santa-panel santa-room" id="room" aria-label="Secret Santa room" data-i18n="aria-label" tabindex="-1" hidden>
    <header class="santa-room-toolbar">
      <button type="button" class="santa-secondary" id="leave-room" data-i18n>Back to lobby</button>
      <button type="button" class="santa-secondary" id="show-admin" aria-controls="admin-form" aria-expanded="false" data-i18n>Admin</button>
    </header>
    <div class="santa-code-box">
      <span data-i18n>Room</span>
      <code id="room-code"></code>
    </div>
    <p id="room-status" class="santa-note"></p>
    <div class="santa-actions santa-room-actions" id="room-actions">
      <button type="button" id="show-submit" aria-controls="submit-form" aria-expanded="false" data-i18n disabled>Submit Present</button>
      <button type="button" id="get-present" aria-controls="draw-form" aria-expanded="false" data-i18n disabled>Get Present</button>
    </div>

    <form class="santa-room-form" id="submit-form" hidden>
      <label for="keyphrase" data-i18n>Your secret keyphrase</label>
      <input id="keyphrase" name="keyphrase" maxlength="120" required autocomplete="off" spellcheck="false" aria-describedby="keyphrase-help">
      <p class="santa-note" id="keyphrase-help" data-i18n>Choose a unique phrase and keep it private. You’ll need it to draw a gift.</p>
      <label for="gift-image" data-i18n>Gift photo</label>
      <div class="santa-photo-picker">
        <input type="file" id="gift-image" name="image" accept="image/*,.heic,.heif" required>
        <span class="santa-photo-picker-icon" aria-hidden="true"></span>
        <span class="santa-photo-picker-text">
          <strong data-i18n>Choose a photo</strong>
          <span class="santa-note" id="selected-photo" hidden></span>
        </span>
      </div>
      <p class="santa-note" data-i18n>Take turns submitting gifts.</p>
      <button data-i18n>Send present</button>
    </form>
    <form class="santa-room-form" id="draw-form" hidden>
      <label for="draw-keyphrase" data-i18n>Your secret keyphrase</label>
      <input type="password" id="draw-keyphrase" name="keyphrase" maxlength="120" required autocomplete="off" spellcheck="false" placeholder="Use the phrase you submitted" data-i18n="placeholder">
      <button data-i18n>Draw my present</button>
    </form>
    <form class="santa-room-form" id="admin-form" hidden>
      <label for="admin-code" data-i18n>Admin code</label>
      <input type="password" id="admin-code" name="adminCode" inputmode="numeric" maxlength="6" required autocomplete="off" spellcheck="false">
      <p id="admin-present-count" class="santa-note santa-present-count"></p>
      <fieldset class="santa-methods" id="draw-methods">
        <legend data-i18n>Draw method</legend>
        <label class="santa-method">
          <input type="radio" name="drawMethod" value="circle" checked>
          <span><strong data-i18n>Round the Tree</strong><small data-i18n>Everyone gets the next gift in a shuffled circle.</small></span>
        </label>
        <label class="santa-method">
          <input type="radio" name="drawMethod" value="shuffle">
          <span><strong data-i18n>Snowfall Shuffle</strong><small data-i18n>Shuffles all gifts and rules out self-matches.</small></span>
        </label>
        <label class="santa-method">
          <input type="radio" name="drawMethod" value="swap">
          <span><strong data-i18n>Gift Swap</strong><small data-i18n>Pairs trade gifts, with one trio if the room has an odd number.</small></span>
        </label>
      </fieldset>
      <button id="unlock-vault" data-i18n>Unlock vault</button>
      <button id="end-room" data-i18n hidden>End room</button>
    </form>
    <section class="santa-reveal" id="gift-result" aria-label="Gift reveal" data-i18n="aria-label" hidden>
      <div class="santa-photo-frame">
        <img id="gift-photo" alt="Photo of your Secret Santa present" data-i18n="alt" tabindex="-1" referrerpolicy="no-referrer">
        <div class="santa-wrapping" id="gift-wrapping" aria-hidden="true">
          <span class="santa-wrap-left"></span>
          <span class="santa-wrap-right"></span>
          <span class="santa-wrap-knot"></span>
        </div>
        <p id="unwrapping-message" role="status" data-i18n hidden>Unwrapping the present</p>
      </div>
    </section>
  </section>

  <p class="santa-message" id="santa-message" role="status" hidden>
    <span class="santa-message-emblem" aria-hidden="true">
      <span class="santa-message-bell"></span>
      <span class="santa-message-motion" id="message-motion" hidden><span></span><span></span><span></span></span>
    </span>
    <span id="message-text"></span>
  </p>
  <noscript>Enable JavaScript to play Secret Santa.</noscript>
</main>
