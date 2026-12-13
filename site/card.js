// 1080×1920 story images drawn on a canvas: an answered question, or an invite to ask.
import { t } from "./i18n.js";
import { links } from "./api.js";

const W = 1080, H = 1920;
const SANS = `"Inter", -apple-system, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif`;
const SERIF = `"Noto Serif SC", "Songti SC", "SimSun", serif`;

// Split into words for Latin text and single characters for CJK, then fill lines.
function wrap(ctx, text, max) {
  const lines = [];
  for (const para of String(text).split("\n")) {
    const tokens = para.match(/[A-Za-z0-9'’.,!?;:%&@#$()\-]+\s*|\s+|./gu) || [""];
    let line = "";
    for (const tok of tokens) {
      if (ctx.measureText(line + tok).width <= max || !line) { line += tok; continue; }
      if (/^\s+$/.test(tok)) continue;
      lines.push(line.trimEnd());
      line = tok.trimStart();
      // a single very long Latin word: break it by characters
      while (ctx.measureText(line).width > max) {
        let i = line.length;
        while (i > 1 && ctx.measureText(line.slice(0, i)).width > max) i--;
        lines.push(line.slice(0, i));
        line = line.slice(i);
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

// Shrink the font until the text fits in maxLines, then ellipsize.
function fit(ctx, text, max, size, minSize, maxLines, family, weight) {
  let lines;
  for (; size >= minSize; size -= 4) {
    ctx.font = `${weight} ${size}px ${family}`;
    lines = wrap(ctx, text, max);
    if (lines.length <= maxLines) return { lines, size };
  }
  size = minSize;
  ctx.font = `${weight} ${size}px ${family}`;
  lines = wrap(ctx, text, max).slice(0, maxLines);
  lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,2}$/u, "") + "…";
  return { lines, size };
}

function round(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function ink(hex) {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.62 ? "#1c1b19" : "#ffffff";
}

function footer(ctx, box, y) {
  const fg = ink(box.color);
  ctx.fillStyle = fg;
  ctx.globalAlpha = 0.85;
  ctx.textAlign = "center";
  ctx.font = `600 40px ${SANS}`;
  ctx.fillText(t("storyFooter"), W / 2, y);
  ctx.globalAlpha = 1;
  // link pill
  ctx.font = `600 38px ${SANS}`;
  const url = links.short(box.handle);
  const w = Math.min(W - 120, ctx.measureText(url).width + 80);
  round(ctx, (W - w) / 2, y + 36, w, 88, 44);
  ctx.fillStyle = fg === "#ffffff" ? "rgba(255,255,255,.16)" : "rgba(0,0,0,.1)";
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.fillText(url, W / 2, y + 94, W - 160);
}

async function ready() {
  try { await document.fonts.ready; } catch {}
}

// q: {body, answer}, box: {name, handle, color}
export async function answerCard(box, q) {
  await ready();
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.fillStyle = box.color;
  ctx.fillRect(0, 0, W, H);

  const pad = 96, cardX = 72, cardW = W - 144, inner = cardW - pad * 2;
  // measure
  const qf = fit(ctx, q.body, inner, 64, 40, 7, SERIF, 600);
  const qLine = qf.size * 1.42;
  let af = null, aLine = 0;
  if (q.answer) { af = fit(ctx, q.answer, inner, 52, 34, 12, SANS, 400); aLine = af.size * 1.55; }

  const headH = 168; // coloured band with "anonymous question"
  const qH = qf.lines.length * qLine + 96;
  const aH = af ? af.lines.length * aLine + 150 : 0;
  const cardH = headH + qH + aH;
  const cardY = Math.max(180, (H - 360 - cardH) / 2);

  // card
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.18)"; ctx.shadowBlur = 60; ctx.shadowOffsetY = 20;
  round(ctx, cardX, cardY, cardW, cardH, 48);
  ctx.fillStyle = "#fbf9f4"; ctx.fill();
  ctx.restore();

  // header band
  ctx.save();
  round(ctx, cardX, cardY, cardW, cardH, 48); ctx.clip();
  ctx.fillStyle = "#1c1b19";
  ctx.fillRect(cardX, cardY, cardW, headH);
  ctx.restore();
  ctx.fillStyle = "#fbf9f4";
  ctx.textAlign = "left";
  ctx.font = `600 42px ${SANS}`;
  ctx.fillText(t("asked"), cardX + pad, cardY + 100);
  ctx.textAlign = "right";
  ctx.globalAlpha = 0.6;
  ctx.font = `500 36px ${SANS}`;
  ctx.fillText(`@${box.handle}`, cardX + cardW - pad, cardY + 100);
  ctx.globalAlpha = 1;

  // question
  ctx.textAlign = "left";
  ctx.fillStyle = "#1c1b19";
  ctx.font = `600 ${qf.size}px ${SERIF}`;
  let y = cardY + headH + 64 + qf.size;
  for (const l of qf.lines) { ctx.fillText(l, cardX + pad, y); y += qLine; }

  if (af) {
    y += 20;
    ctx.fillStyle = "#e6e1d6";
    ctx.fillRect(cardX + pad, y - qLine + 30, inner, 3);
    y += 50;
    ctx.fillStyle = box.color;
    ctx.font = `700 34px ${SANS}`;
    ctx.fillText(box.name, cardX + pad, y);
    y += 36 + af.size;
    ctx.fillStyle = "#3a3833";
    ctx.font = `400 ${af.size}px ${SANS}`;
    for (const l of af.lines) { ctx.fillText(l, cardX + pad, y); y += aLine; }
  }

  footer(ctx, box, Math.min(H - 200, cardY + cardH + 150));
  return c;
}

// Invite card for the ask link.
export async function inviteCard(box) {
  await ready();
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const ctx = c.getContext("2d");
  ctx.fillStyle = box.color;
  ctx.fillRect(0, 0, W, H);
  const fg = ink(box.color);

  const cardX = 72, cardW = W - 144, cardY = 560, cardH = 560;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.18)"; ctx.shadowBlur = 60; ctx.shadowOffsetY = 20;
  round(ctx, cardX, cardY, cardW, cardH, 48);
  ctx.fillStyle = "#fbf9f4"; ctx.fill();
  ctx.restore();

  ctx.textAlign = "center";
  ctx.fillStyle = fg;
  ctx.font = `700 64px ${SANS}`;
  ctx.fillText(box.name, W / 2, cardY - 150);
  ctx.globalAlpha = 0.75;
  ctx.font = `500 40px ${SANS}`;
  ctx.fillText(`@${box.handle}`, W / 2, cardY - 80);
  ctx.globalAlpha = 1;

  ctx.fillStyle = "#1c1b19";
  const pf = fit(ctx, box.prompt || t("storyAsk"), cardW - 160, 76, 44, 4, SERIF, 600);
  const lh = pf.size * 1.4;
  let y = cardY + cardH / 2 - ((pf.lines.length - 1) * lh) / 2 + pf.size * 0.35 - 30;
  for (const l of pf.lines) { ctx.fillText(l, W / 2, y); y += lh; }

  // fake input line
  round(ctx, cardX + 80, cardY + cardH - 150, cardW - 160, 80, 40);
  ctx.fillStyle = "#efebe2"; ctx.fill();
  ctx.fillStyle = "#8b867b";
  ctx.font = `500 34px ${SANS}`;
  ctx.fillText(t("askPh"), W / 2, cardY + cardH - 98);

  footer(ctx, box, cardY + cardH + 260);
  return c;
}
