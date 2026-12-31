import { reconnectState } from "./reconnect-state.js";

const $ = (id) => document.getElementById(id);
const paths = {
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2 M12 17h.01",
  sound: "M3 9h4l5-5v16l-5-5H3z M16 8q4 4 0 8 M19 5q7 7 0 14",
  mute: "M3 9h4l5-5v16l-5-5H3z M16 10l5 5m0-5-5 5",
  expand: "M4 9V4h5m6 0h5v5m0 6v5h-5M4 15v5h5",
  edit: "M4 15 16 3q1-1 2 0l3 3q1 1 0 2L9 20l-6 1z M14 5l5 5",
  cursor: "M3 3l18 7-8 3-3 8z M13 13l7 7",
  arrow: "M4 12h16m-6-6 6 6-6 6",
};
function icon(key) {
  const size = key === "cursor" || key === "edit" ? 17 : 20;
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[key]}"/></svg>`;
}
document
  .querySelectorAll("[data-icon]")
  .forEach((el) => (el.innerHTML = icon(el.dataset.icon)));
const sprites = [
  [
    "..#...#..",
    "...###...",
    "..#####..",
    ".##.#.##.",
    "#########",
    "#.#####.#",
    "#.#...#.#",
    "...#.#...",
  ],
  [
    "...###...",
    "..#####..",
    ".#######.",
    ".##.#.##.",
    ".##.#.##.",
    ".#######.",
    ".#######.",
    ".#.###.#.",
  ],
  [
    ".##...##.",
    "#########",
    "#########",
    "##.###.##",
    "#########",
    ".#######.",
    "..#####..",
    "....#....",
  ],
  [
    "....#....",
    "...###...",
    "...###...",
    "#########",
    ".##.#.##.",
    "..#####..",
    "..##.##..",
    ".##...##.",
  ],
  [
    "...###...",
    "..#####..",
    "..#####.#",
    "#.#.#.#.#",
    "#.#######",
    "#######..",
    "..#####..",
    "..#####..",
  ],
  [
    ".#.....#.",
    "###...###",
    "#########",
    "#########",
    "##.###.##",
    "####.####",
    ".#######.",
    "..#...#..",
  ],
];
function avatar(player, size = 30) {
  const art = sprites[(player.id - 1) % sprites.length];
  const pixels = art
    .flatMap((row, y) =>
      [...row].map((c, x) => (c === "#" ? `M${x} ${y + 1}h1v1h-1z` : "")),
    )
    .join("");
  return `<svg viewBox="-1 0 11 10" width="${size}" height="${size}" shape-rendering="crispEdges" aria-hidden="true">
    <path stroke="#33234b" stroke-width=".9" d="${pixels}"/>
    <path fill="${player.color}" d="${pixels}"/></svg>`;
}

const grid = $("grid"),
  viewport = $("viewport"),
  modal = $("modal");
let socket,
  me,
  width,
  starters,
  players,
  tiles,
  cells,
  retry = 500,
  noticeTimer,
  hasSyncedBoard = false;
function notice(text) {
  $("notice").textContent = text;
  $("notice").style.display = "block";
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => ($("notice").style.display = "none"), 1600);
}
function paint(i, animate = false) {
  const cell = cells[i],
    owner = players.get(tiles[i]?.owner);
  const ownership =
    owner?.id === me
      ? "owned by you"
      : owner
        ? "owned by " + owner.name + ". Press Enter or Space to steal"
        : "unclaimed. Press Enter or Space to claim";
  cell.classList.toggle("owned", !!owner);
  cell.classList.toggle("mine", owner?.id === me);
  cell.setAttribute("aria-label", `Tile ${i + 1}, ${ownership}.`);
  if (owner) cell.style.setProperty("--color", owner.color);
  if (animate) cell.classList.add("pop");
}
grid.onanimationend = (e) => e.target.classList.remove("pop");
function init(data) {
  const previousIndex = Number(
      grid.querySelector('[tabindex="0"]')?.dataset.index,
    ),
    hadTileFocus =
      grid.contains(document.activeElement) &&
      document.activeElement.matches(".tile");
  me = data.me;
  width = data.width;
  starters = data.starters;
  players = new Map(data.players.map((p) => [p.id, p]));
  tiles = Array(width * data.height);
  data.tiles.forEach((t) => (tiles[t.i] = t));
  grid.style.gridTemplateRows = "repeat(" + data.height + ",minmax(0,1fr))";
  grid.style.gridTemplateColumns = "repeat(" + width + ",1fr)";
  document.body.style.setProperty("--mine", players.get(me).color);
  const { nextIndex, restoreFocus, notice: connectionNotice } = reconnectState({
    hasSyncedBoard,
    hadTileFocus,
    previousIndex,
    tileCount: tiles.length,
  });
  cells = Array.from(tiles, (_, i) => {
    const cell = document.createElement("button");
    cell.className = "tile";
    cell.dataset.index = i;
    cell.tabIndex = i === nextIndex ? 0 : -1;
    return cell;
  });
  grid.replaceChildren(...cells);
  cells.forEach((_, i) => paint(i));
  if (restoreFocus) cells[nextIndex].focus();
  document.body.classList.add("ready");
  $("live").textContent = "Live";
  notice(connectionNotice);
  if (modal.open && !$("rename").hidden && renameStatus.textContent)
    renameStatus.textContent = "Back online. Select Save name to try again.";
  hasSyncedBoard = true;
  retry = 500;
}
function updateStat(id, value) {
  const el = $(id);
  if (el.textContent === String(value)) return;
  el.textContent = value;
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
    el.animate(
      [
        { transform: "scale(1.22)", color: "#8540da" },
        { transform: "scale(1)" },
      ],
      { duration: 280 },
    );
}
function stats() {
  const counts = new Map();
  let total = 0;
  tiles.forEach((t) => {
    counts.set(t.owner, (counts.get(t.owner) || 0) + 1);
    total++;
  });
  const rows = [...counts.keys()].sort(
    (a, b) => counts.get(b) - counts.get(a) || a - b,
  );
  const ranks = new Map();
  rows.forEach((id, index) => {
    const previous = rows[index - 1];
    ranks.set(
      id,
      counts.get(previous) === counts.get(id) ? ranks.get(previous) : index + 1,
    );
  });
  $("name").textContent = players.get(me).name;
  $("face").innerHTML = avatar(players.get(me), 40);
  updateStat("score", counts.get(me) || 0);
  updateStat("rank", counts.has(me) ? "#" + ranks.get(me) : "—");
  $("claimed").textContent = total + " / " + tiles.length + " claimed";
  $("meter").replaceChildren(
    ...rows.map((id) => {
      const el = document.createElement("div");
      el.style.background = players.get(id).color;
      el.style.width = (counts.get(id) / tiles.length) * 100 + "%";
      return el;
    }),
  );
  function row(id, details = false) {
    const player = players.get(id),
      li = document.createElement("li");
    li.dataset.rank = ranks.get(id) || 0;
    li.title = id <= starters ? "Starter artist" : player.name;
    li.innerHTML =
      "<b>" + (counts.has(id) ? ranks.get(id) : "–") + "</b>" + avatar(player);
    li.append(player.name);
    if (id === me || (details && id <= starters)) {
      const tag = document.createElement("em");
      tag.textContent = id === me ? "You" : "Starter";
      li.append(tag);
    }
    const score = document.createElement("span");
    score.textContent = counts.get(id) || 0;
    li.append(score);
    return li;
  }
  $("list").replaceChildren(...rows.slice(0, 6).map((id) => row(id)));
  if (!$("roster").hidden) {
    if (!counts.has(me)) rows.push(me);
    $("roster")
      .querySelector("ol")
      .replaceChildren(...rows.map((id) => row(id, true)));
  }
}
function connect() {
  socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") +
      location.host +
      "/live",
  );
  socket.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.type === "online")
      return ($("online").textContent = data.count + " online");
    if (data.type === "renamed" || data.type === "error") {
      if (data.renameId === undefined) return notice(data.message);
      if (data.renameId !== pendingRename) return;
      setPendingRename(null);
      if (data.type === "renamed") modal.close();
      else renameStatus.textContent = "Name not saved. " + data.message;
      return;
    }
    if (data.type === "init") init(data);
    else {
      players.set(data.player.id, data.player);
      if (data.type === "claim") {
        const previous = tiles[data.i]?.owner;
        if (previous === me)
          notice(data.player.name + " stole a tile from you");
        tiles[data.i] = { owner: data.player.id, version: data.version };
        paint(data.i, true);
        if (data.player.id === me) {
          chime();
          const rect = cells[data.i].getBoundingClientRect();
          const point = document.createElement("div");
          point.className = "point";
          point.textContent = "+1";
          const markerX = Math.min(
            Math.max(rect.left + rect.width / 2, 22),
            window.innerWidth - 22,
          );
          const markerY = Math.max(rect.top + rect.height * 0.25, 42);
          point.style.left = markerX + "px";
          point.style.top = markerY + "px";
          document.body.append(point);
          setTimeout(() => point.remove(), 650);
        }
      } else
        tiles.forEach((t, i) => {
          if (t.owner === data.player.id) paint(i);
        });
    }
    stats();
  };
  socket.onclose = () => {
    document.body.classList.remove("ready");
    $("online").textContent = "Reconnecting…";
    $("live").textContent = "Offline";
    notice("Connection lost. Reconnecting");
    if (modal.open && !$("rename").hidden) showOfflineDraft();
    setTimeout(connect, retry);
    retry = Math.min(8000, retry * 2);
  };
}
function canSend() {
  return document.body.classList.contains("ready") && socket.readyState === WebSocket.OPEN;
}
function send(data) {
  if (!canSend()) return false;
  socket.send(JSON.stringify(data));
  return true;
}
let sound = localStorage.sound !== "off",
  context;
function soundIcon() {
  $("audio").innerHTML = icon(sound ? "sound" : "mute");
  $("audio").setAttribute("aria-pressed", sound);
}
function chime() {
  if (!sound || !context) return;
  const o = context.createOscillator(),
    g = context.createGain(),
    t = context.currentTime;
  o.frequency.setValueAtTime(510, t);
  o.frequency.exponentialRampToValueAtTime(900, t + 0.07);
  g.gain.setValueAtTime(0.065, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
  o.connect(g).connect(context.destination);
  o.start();
  o.stop(t + 0.13);
}
$("audio").onclick = () => {
  sound = !sound;
  localStorage.sound = sound ? "on" : "off";
  soundIcon();
  if (sound && window.AudioContext) {
    context ??= new AudioContext();
    chime();
  }
};
soundIcon();
let zoom = 1,
  drag,
  moved = false;
function scale(next) {
  const x = (viewport.scrollLeft + viewport.clientWidth / 2) / grid.offsetWidth;
  const y =
    (viewport.scrollTop + viewport.clientHeight / 2) / grid.offsetHeight;
  zoom = Math.max(1, Math.min(next, 4));
  grid.style.width = zoom * 100 + "%";
  viewport.style.aspectRatio = "38/26";
  viewport.scrollLeft = x * grid.offsetWidth - viewport.clientWidth / 2;
  viewport.scrollTop = y * grid.offsetHeight - viewport.clientHeight / 2;
  $("reset").textContent = zoom * 100 + "%";
  $("out").disabled = zoom === 1;
  $("in").disabled = zoom === 4;
}
$("out").onclick = () => scale(zoom - 0.5);
$("in").onclick = () => scale(zoom + 0.5);
$("reset").onclick = () => scale(1);
$("full").onclick = () => document.body.classList.toggle("expanded");
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !modal.open)
    document.body.classList.remove("expanded");
});
viewport.onpointerdown = (e) => {
  moved = false;
  if (e.pointerType === "mouse" && zoom > 1)
    drag = {
      x: e.clientX,
      y: e.clientY,
      left: viewport.scrollLeft,
      top: viewport.scrollTop,
    };
};
window.addEventListener("pointerup", () => (drag = null));
window.addEventListener("pointercancel", () => (drag = null));
viewport.onpointermove = (e) => {
  const tip = $("tip"),
    i = e.target.dataset.index;
  if (drag && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) {
    moved = true;
    viewport.scrollTo(
      drag.left + drag.x - e.clientX,
      drag.top + drag.y - e.clientY,
    );
  }
  if (i === undefined || drag || e.pointerType !== "mouse" || !tiles[i])
    return (tip.style.display = "none");
  const p = players.get(tiles[i].owner);
  tip.textContent =
    p.name + (p.id === me ? " (you)" : p.id <= starters ? " · Starter" : "");
  tip.style.display = "block";
  tip.style.left =
    Math.min(e.clientX + 15, innerWidth - tip.offsetWidth - 6) + "px";
  tip.style.top = e.clientY - 42 + "px";
};
viewport.onpointerleave = () => ($("tip").style.display = "none");
grid.onclick = (e) => {
  const i = Number(e.target.dataset.index);
  if (!Number.isInteger(i) || (moved && e.detail)) return;
  if (sound && window.AudioContext) context ??= new AudioContext();
  $("tip").style.display = "none";
  if (!send({ type: "claim", i, version: tiles[i]?.version ?? 0 }))
    notice("Waiting for connection");
};
grid.addEventListener("focusin", (e) => {
  if (!e.target.matches(".tile")) return;
  const current = grid.querySelector('[tabindex="0"]');
  if (current === e.target) return;
  if (current) current.tabIndex = -1;
  e.target.tabIndex = 0;
});
grid.onkeydown = (e) => {
  const step = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -width,
    ArrowDown: width,
  }[e.key];
  if (!step) return;
  e.preventDefault();
  const index = Number(e.target.dataset.index);
  if (
    (step === 1 && index % width === width - 1) ||
    (step === -1 && index % width === 0)
  )
    return;
  const target = cells[index + step];
  if (target) {
    grid.querySelector('[tabindex="0"]').tabIndex = -1;
    target.tabIndex = 0;
    target.focus();
  }
};
function show(id) {
  for (const key of ["rules", "rename", "roster"]) $(key).hidden = key !== id;
  if (id === "roster") stats();
  modal.showModal();
}
$("help").onclick = () => show("rules");
$("all").onclick = () => {
  if (me) show("roster");
};
$("close").onclick = () => modal.close();
modal.onclose = () => {
  $("roster").hidden = true;
  setPendingRename(null);
};
modal.onclick = (e) => {
  if (e.target === modal) modal.close();
};
const input = $("rename").querySelector("input");
const renameForm = $("rename");
const renameStatus = $("renameStatus");
const saveName = $("rename").querySelector("button");
let renameSequence = 0;
let pendingRename = null;
function setPendingRename(id) {
  pendingRename = id;
  input.readOnly = id !== null;
  saveName.setAttribute("aria-disabled", String(id !== null));
  renameForm.setAttribute("aria-busy", String(id !== null));
}
function showOfflineDraft() {
  setPendingRename(null);
  renameStatus.textContent = "Offline. Your draft is here. Try again when connected.";
}
$("edit").onclick = () => {
  if (!me) return;
  if (canSend()) renameStatus.textContent = "";
  else showOfflineDraft();
  input.value = players.get(me).name;
  show("rename");
  input.select();
};
$("rename").onsubmit = (e) => {
  e.preventDefault();
  if (pendingRename !== null || !input.value.trim()) return;
  const renameId = ++renameSequence;
  if (!send({ type: "rename", name: input.value, renameId }))
    return showOfflineDraft();
  setPendingRename(renameId);
  renameStatus.textContent = "Saving name…";
};
$("roster").hidden = true;
scale(1);
connect();
