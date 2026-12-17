'use strict';

/**
 * Prepara o logo para a faixa do comprovante sem alterar o arquivo oficial.
 * Recorta margem transparente. Se o fundo for um bloco preto ou branco,
 * tira só esse fundo na composição — o símbolo fica sobre a cor do escritório.
 */
const fs = require('fs');
const zlib = require('zlib');

function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function unfilter(raw, width, channels) {
  const stride = width * channels;
  const rowBytes = stride + 1;
  const height = Math.floor(raw.length / rowBytes);
  const out = Buffer.alloc(height * stride);
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * rowBytes];
    const src = raw.subarray(y * rowBytes + 1, y * rowBytes + 1 + stride);
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? cur[x - channels] : 0;
      const up = prev[x];
      const ul = x >= channels ? prev[x - channels] : 0;
      const v = src[x];
      if (filter === 1) cur[x] = (v + left) & 255;
      else if (filter === 2) cur[x] = (v + up) & 255;
      else if (filter === 3) cur[x] = (v + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) cur[x] = (v + paeth(left, up, ul)) & 255;
      else cur[x] = v;
    }
    cur.copy(out, y * stride);
    prev = cur;
  }
  return { pixels: out, height };
}

function decodePng(buffer) {
  if (!buffer || buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47) return null;
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (pos + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    const data = buffer.subarray(pos + 8, pos + 8 + len);
    pos += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') break;
  }
  if (!width || !height || bitDepth !== 8 || interlace !== 0) return null;
  if (colorType !== 2 && colorType !== 6) return null;
  const channels = colorType === 6 ? 4 : 3;
  let inflated;
  try {
    inflated = zlib.inflateSync(Buffer.concat(idat));
  } catch {
    return null;
  }
  const plane = unfilter(inflated, width, channels);
  if (plane.height !== height) return null;
  const rgba = Buffer.alloc(width * height * 4);
  for (let i = 0, p = 0; i < width * height; i += 1, p += channels) {
    rgba[i * 4] = plane.pixels[p];
    rgba[i * 4 + 1] = plane.pixels[p + 1];
    rgba[i * 4 + 2] = plane.pixels[p + 2];
    rgba[i * 4 + 3] = channels === 4 ? plane.pixels[p + 3] : 255;
  }
  return { width, height, rgba };
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function cropAlpha(width, height, rgba) {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (rgba[(y * width + x) * 4 + 3] < 8) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    rgba.copy(out, y * w * 4, ((minY + y) * width + minX) * 4, ((minY + y) * width + maxX + 1) * 4);
  }
  return { width: w, height: h, rgba: out };
}

function aplicarFundoSolido(rgba) {
  const total = rgba.length / 4;
  let pretos = 0;
  let brancos = 0;
  let claros = 0;
  let escuros = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] < 8) continue;
    const mx = Math.max(rgba[i], rgba[i + 1], rgba[i + 2]);
    const mn = Math.min(rgba[i], rgba[i + 1], rgba[i + 2]);
    if (mx <= 28) pretos += 1;
    if (mn >= 250) brancos += 1;
    if (mx >= 180) claros += 1;
    if (mx <= 80) escuros += 1;
  }
  const modo = pretos / total >= 0.45 && claros > 0
    ? 'preto'
    : brancos / total >= 0.45 && escuros > 0
      ? 'branco'
      : null;
  if (!modo) return rgba;
  const out = Buffer.from(rgba);
  for (let i = 0; i < out.length; i += 4) {
    const mx = Math.max(out[i], out[i + 1], out[i + 2]);
    const mn = Math.min(out[i], out[i + 1], out[i + 2]);
    if (modo === 'preto') {
      if (mx <= 28) out[i + 3] = 0;
      else if (mx <= 70) out[i + 3] = Math.min(out[i + 3], Math.round(255 * (mx - 28) / 42));
    } else if (mn >= 250) {
      out[i + 3] = 0;
    } else if (mn >= 235) {
      out[i + 3] = Math.min(out[i + 3], Math.round(255 * (250 - mn) / 15));
    }
  }
  return out;
}

/** Devolve um PNG em memória, ou null para desenhar o arquivo original. */
function prepararLogoFaixa(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  let decoded;
  try {
    decoded = decodePng(fs.readFileSync(filePath));
  } catch {
    return null;
  }
  if (!decoded) return null;
  const semFundo = aplicarFundoSolido(decoded.rgba);
  const cropped = cropAlpha(decoded.width, decoded.height, semFundo);
  if (!cropped || cropped.width < 2 || cropped.height < 2) return null;
  return encodePng(cropped.width, cropped.height, cropped.rgba);
}

module.exports = {
  prepararLogoFaixa,
  decodePng,
};
