
const GIFTrimCore = (() => {
  function readGif(bytes) {
    const invalid = () => { throw Error('Не удалось прочитать кадры GIF. Проверь файл.'); };
    let p = 0;
    const need = (count) => { if (p + count > bytes.length) invalid(); };
    const u16 = (at) => bytes[at] | bytes[at+1] << 8;
    const has = (at, value) => [...value].every((c,i) => bytes[at+i] === c.charCodeAt(0));
    const blocks = () => {
      for (;;) {
        need(1);
        const size = bytes[p++];
        if (!size) return;
        need(size); p += size;
      }
    };
    need(13);
    if (!has(0,'GIF87a') && !has(0,'GIF89a')) invalid();
    const width = u16(6), height = u16(8);
    if (!width || !height) invalid();
    p = 13;
    if (bytes[10] & 128) { const size = 3 << ((bytes[10] & 7) + 1); need(size); p += size; }
    const header = bytes.subarray(0,p);
    const frames = [];
    let control, repeat = -1, loop, plainText = false, ended = false;
    while (p < bytes.length) {
      const start = p;
      const tag = bytes[p++];
      if (tag === 59) { ended = true; break; }
      if (tag === 33) {
        need(1);
        const label = bytes[p++];
        if (label === 249) {
          need(6);
          if (bytes[p] !== 4 || bytes[p+5] !== 0) invalid();
          control = {start, end:p+6, delay:u16(p+2)*10, disposal:(bytes[p+1] >> 2) & 7, transparent:!!(bytes[p+1] & 1)};
          p += 6;
        } else {
          const loopStart = label === 255 && bytes[p] === 11 && (has(p+1,'NETSCAPE2.0') || has(p+1,'ANIMEXTS1.0'));
          if (loopStart && bytes[p+12] === 3 && bytes[p+13] === 1 && p+16 <= bytes.length) repeat = u16(p+14);
          blocks();
          if (loopStart) loop = bytes.subarray(start,p);
          if (label === 1) { plainText = true; control = null; }
        }
        continue;
      }
      if (tag !== 44) invalid();
      need(9);
      const full = u16(p) === 0 && u16(p+2) === 0 && u16(p+4) === width && u16(p+6) === height;
      const flags = bytes[p+8]; p += 9;
      if (flags & 128) { const size = 3 << ((flags & 7) + 1); need(size); p += size; }
      need(1); p++; blocks();
      const delay = control?.delay ?? 0;
      frames.push({
        delay, previewDelay:delay < 20 ? 100 : delay,
        transparent:!!control?.transparent, independent:full && !control?.transparent && control?.disposal !== 3,
        gce:control ? bytes.subarray(control.start,control.end) : null, image:bytes.subarray(start,p)
      });
      control = null;
      if (frames.length > 2400) throw Error('В GIF больше 2400 кадров. Для быстрой обрезки сначала раздели его на части.');
    }
    if (!ended || !frames.length) invalid();
    return {width,height,frames,header,loop,repeat,plainText};
  }
  function range(gif, first, last) {
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first || last >= gif.frames.length) {
      throw Error('Проверь начало и конец фрагмента.');
    }
    return gif.frames.slice(first,last+1);
  }
  function losslessGif(gif, first, last) {
    const frames = range(gif,first,last);
    if (gif.plainText || (first > 0 && !frames[0].independent)) return null;
    return new Blob([
      gif.header, ...(gif.loop ? [gif.loop] : []),
      ...frames.flatMap((f) => f.gce ? [f.gce,f.image] : [f.image]),
      Uint8Array.of(59)
    ],{type:'image/gif'});
  }
  function indexedPixels(pixels, transparent, encoder) {
    const prefix = transparent ? [[0,0,0]] : [];
    const palette = prefix.slice();
    const colors = new Map();
    const index = new Uint8Array(pixels.length / 4);
    for (let i=0,j=0; i<pixels.length; i+=4,j++) {
      if (transparent && pixels[i+3] < 128) continue;
      const key = (pixels[i] << 16) | (pixels[i+1] << 8) | pixels[i+2];
      let code = colors.get(key);
      if (code === undefined) {
        if (palette.length === 256) {
          const reduced = encoder.quantize(pixels,256-prefix.length);
          const mapped = encoder.applyPalette(pixels,reduced);
          if (transparent) for (let at=0; at<mapped.length; at++) mapped[at] = pixels[at*4+3] < 128 ? 0 : mapped[at]+1;
          return {index:mapped,palette:prefix.concat(reduced)};
        }
        code = palette.length;
        colors.set(key,code);
        palette.push([pixels[i],pixels[i+1],pixels[i+2]]);
      }
      index[j] = code;
    }
    return {index,palette};
  }
  return {readGif,losslessGif,indexedPixels};
})();
