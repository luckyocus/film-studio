"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const looks = [
    ["warm", "暖调日常", "W01"],
    ["cool", "冷调街景", "C02"],
    ["silver", "银盐黑白", "S03"]
  ];
  let current, importId = 0, importing = false, exporting = false;
  let look = "warm", held = null, frame = 0;
  const limitMessage = "浏览器无法处理此尺寸的画布。请尝试较小的照片或更换浏览器。";
  const nextFrame = () => new Promise(resolve => setTimeout(resolve, 0));
  function status(message, error = false) {
    $("status").textContent = message;
    $("status").classList.toggle("error", error);
  }
  function buttons() {
    $("save").disabled = !current || importing || exporting;
    $("compare").disabled = !current || importing;
  }
  function surface(w, h) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", {willReadFrequently:true});
    if (!ctx || canvas.width !== w || canvas.height !== h) throw Error(limitMessage);
    ctx.fillRect(w - 1, h - 1, 1, 1);
    if (ctx.getImageData(w - 1, h - 1, 1, 1).data[3] !== 255) throw Error(limitMessage);
    ctx.clearRect(w - 1, h - 1, 1, 1);
    return {canvas, ctx};
  }
  function draw() {
    if (!current) return;
    const {base, ctx} = current;
    const pixels = new ImageData(new Uint8ClampedArray(base.data), base.width, base.height);
    if (held === null) gradePixels(pixels.data, look, +$("strength").value);
    ctx.putImageData(pixels, 0, 0);
  }
  function update() {
    $("value").textContent = $("strength").value + "%";
    $("strength").style.setProperty("--amount", $("value").textContent);
    const original = held !== null;
    $("compare").setAttribute("aria-pressed", String(original));
    $("viewLabel").textContent = original ? "原图预览" : "调色预览";
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  for (const [id, title, code] of looks) {
    const label = document.createElement("label");
    label.className = "look";
    label.innerHTML = '<input type="radio" name="look"><canvas class="thumb" width="240" height="156" aria-hidden="true"></canvas><span class="film-code" aria-hidden="true"></span><strong></strong>';
    label.querySelector("strong").textContent = title;
    label.querySelector(".film-code").textContent = code;
    const input = label.querySelector("input");
    input.value = id;
    input.checked = id === look;
    input.addEventListener("change", () => { look = id; update(); });
    $("looks").append(label);
  }
  function renderLooks(source) {
    for (const thumb of document.querySelectorAll(".thumb")) {
      const context = thumb.getContext("2d", {willReadFrequently:true});
      if (!context) continue;
      const {width, height} = thumb;
      const scale = Math.max(width / source.width, height / source.height);
      const cropWidth = width / scale, cropHeight = height / scale;
      context.clearRect(0, 0, width, height);
      context.drawImage(source, (source.width - cropWidth) / 2, (source.height - cropHeight) / 2,
        cropWidth, cropHeight, 0, 0, width, height);
      const pixels = context.getImageData(0, 0, width, height);
      gradePixels(pixels.data, thumb.previousElementSibling.value, 100);
      context.putImageData(pixels, 0, 0);
    }
  }
  let request;
  for (const [key, sample] of Object.entries(samples)) {
    const button = document.createElement("button");
    button.dataset.sample = key;
    button.textContent = sample.label;
    button.onclick = () => load(null, key);
    $("samples").append(button);
  }
  function sampleState(pending) {
    for (const button of $("samples").children) {
      button.setAttribute("aria-pressed", String(button.dataset.sample === current?.key));
      button.setAttribute("aria-busy", String(button.dataset.sample === pending));
    }
  }
  async function load(file, key) {
    release();
    const id = ++importId;
    request?.abort();
    request = null;
    sampleState(key);
    const sample = samples[key];
    let offline = false;
    let decoded = null;
    importing = true;
    buttons();
    status(file ? "正在读取照片…" : "正在载入" + sample.label + "样片…");
    try {
      if (file && (/svg/i.test(file.type) || /\.svgz?$/i.test(file.name) ||
          (file.type && !file.type.startsWith("image/")))) throw Error("不支持此文件，请选择 JPG、PNG 或浏览器可解码的位图。");
      // Match raster signatures rather than trusting a filename or MIME label.
      if (file) {
        const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
        const sig = String.fromCharCode(...head);
        const raster = sig.startsWith("\xff\xd8\xff") || sig.startsWith("\x89PNG\r\n\x1a\n") ||
          /^(GIF8[79]a|BM|RIFF....WEBP|II\x2a\x00|MM\x00\x2a)/s.test(sig) || sig.slice(4, 8) === "ftyp";
        if (!raster) throw Error("无法识别此位图，请选择 JPG 或 PNG。");
      }
      if (file) {
        if (!window.createImageBitmap) throw Error("此浏览器缺少位图解码功能，请使用新版浏览器。");
        try { decoded = await createImageBitmap(file, {imageOrientation:"from-image"}); }
        catch { throw Error("照片解码失败。请检查文件格式、文件大小或可用内存。"); }
      } else {
        const controller = request = new AbortController();
        const {signal} = controller;
        const timer = setTimeout(() => controller.abort(), 3000);
        try {
          // Decoding itself is not abortable. Stop waiting even during decode.
          decoded = await Promise.race([
            fetchSample(sample, signal),
            new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), {once:true}))
          ]);
        } catch {
          if (id !== importId) return;
          offline = true;
          decoded = testChart();
        } finally {
          clearTimeout(timer);
          if (request === controller) request = null;
        }
      }
      if (id !== importId) return;
      const image = decoded;
      const w = image.width, h = image.height;
      const scale = Math.min(1, 1500 / Math.max(w, h));
      const {canvas, ctx} = surface(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)));
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const base = ctx.getImageData(0, 0, canvas.width, canvas.height);
      canvas.id = "preview";
      canvas.setAttribute("aria-label", offline ? "Canvas 测试图，非实拍，非校准用" : "当前照片预览");
      $("preview").replaceWith(canvas);
      current?.image.close?.();
      const name = file ? file.name : offline ? "Canvas 测试图" : sample.label;
      current = {image, w, h, base, ctx, name, key:offline ? undefined : key};
      decoded = null;
      $("name").textContent = current.name;
      $("name").title = current.name;
      $("dimensions").textContent = w + " × " + h;
      $("sampleTag").hidden = !!file;
      $("sampleTag").textContent = file ? "" : offline ? "非实拍 · 非校准用" : "Unsplash";
      update();
      renderLooks(canvas);
      status(file ? "照片已载入，可继续拖入照片替换。" :
        offline ? sample.label + "网络加载失败 · 已显示 Canvas 测试图" : sample.label + "样片已就绪 · 可拖入照片替换");
    } catch (err) {
      if (id === importId) status(err.name === "Error" ? err.message : limitMessage, true);
    } finally {
      decoded?.close?.();
      if (id === importId) { importing = false; buttons(); sampleState(); }
    }
  }
  const strength = $("strength");
  strength.oninput = update;
  strength.addEventListener("dblclick", () => {
    strength.value = strength.defaultValue;
    update();
  });
  const compare = $("compare");
  function release() {
    if (held === null) return;
    held = null;
    update();
  }
  compare.addEventListener("pointerdown", event => {
    if (compare.disabled || held !== null || !event.isPrimary || event.button !== 0) return;
    held = event.pointerId;
    try { compare.setPointerCapture(held); } catch {}
    update();
  });
  function endPointer(event) {
    if (held === event.pointerId) release();
  }
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);
  compare.addEventListener("lostpointercapture", endPointer);
  compare.addEventListener("keydown", event => {
    if (document.activeElement !== compare || ![" ", "Enter"].includes(event.key)) return;
    event.preventDefault();
    if (event.repeat || held !== null || compare.disabled) return;
    held = event.key;
    update();
  });
  compare.addEventListener("keyup", event => {
    if (held !== event.key) return;
    event.preventDefault();
    release();
  });
  compare.addEventListener("blur", release);
  window.addEventListener("blur", release);
  document.addEventListener("visibilitychange", release);
  $("pick").onclick = () => $("file").click();
  $("file").onchange = e => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) load(file);
  };
  const drop = $("drop");
  const split = $("split");
  function resizePreview(percent) {
    const height = Math.max(35, Math.min(72, Math.round(percent)));
    split.setAttribute("aria-valuenow", height);
    split.parentElement.style.setProperty("--preview-height", height + "%");
  }
  split.onpointerdown = event => split.setPointerCapture(event.pointerId);
  split.onpointermove = event => {
    if (!split.hasPointerCapture(event.pointerId)) return;
    const area = split.parentElement.getBoundingClientRect();
    resizePreview((event.clientY - area.top - split.offsetHeight / 2) * 100 / area.height);
  };
  split.onkeydown = event => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    resizePreview(Number(split.getAttribute("aria-valuenow")) + (event.key === "ArrowUp" ? -5 : 5));
  };
  let depth = 0;
  drop.ondragenter = e => { e.preventDefault(); depth++; drop.classList.add("over"); };
  drop.ondragleave = () => { if (--depth <= 0) drop.classList.remove("over"); };
  window.ondragover = e => e.preventDefault();
  window.ondrop = e => {
    e.preventDefault();
    depth = 0;
    drop.classList.remove("over");
    if (e.dataTransfer.files.length) load(e.dataTransfer.files[0]);
  };
  $("save").onclick = async () => {
    const source = current, id = importId, style = look, strength = +$("strength").value;
    const format = $("format").value, mime = "image/" + format;
    let target;
    exporting = true;
    buttons();
    status("正在按原尺寸导出…");
    try {
      await nextFrame();
      if (id !== importId) return;
      target = surface(source.w, source.h);
      const {canvas, ctx} = target;
      ctx.drawImage(source.image, 0, 0, source.w, source.h);
      const rows = Math.max(1, Math.floor(500000 / source.w));
      if (strength) for (let y = 0; y < source.h; y += rows) {
        const tile = ctx.getImageData(0, y, source.w, Math.min(rows, source.h - y));
        gradePixels(tile.data, style, strength);
        ctx.putImageData(tile, 0, y);
        await nextFrame();
        if (id !== importId) return;
      }
      if (format === "jpeg") {
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, source.w, source.h);
      }
      if (ctx.isContextLost?.()) throw Error(limitMessage);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, 0.94));
      if (id !== importId) return;
      if (!blob || blob.type !== mime) throw Error(limitMessage);
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url;
      link.download = source.name.replace(/\.[^.]+$/, "") + "-" + style + "." + (format === "jpeg" ? "jpg" : "png");
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      status("已生成 " + (format === "jpeg" ? "JPG" : "PNG") + " · " + source.w + " × " + source.h);
    } catch {
      if (id === importId) status("导出失败。" + limitMessage, true);
    } finally {
      if (target) target.canvas.width = 0;
      exporting = false;
      buttons();
    }
  };
  load(null, "sunset");
})();
