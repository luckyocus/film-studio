// Local Chrome DevTools connection only. Requires Node 22+ and Chromium.
const {spawn} = require("node:child_process");
const {once} = require("node:events");
const {mkdtemp, rmdir} = require("node:fs/promises");
const {tmpdir} = require("node:os");
const {pathToFileURL} = require("node:url");
const path = require("node:path");
const assert = require("node:assert/strict");

function checkLayout() {
  const controls = ["samples", "viewLabel", "compare", "status"].map(id =>
    document.getElementById(id).getBoundingClientRect());
  for (const [i, a] of controls.entries()) {
    if (a.left < 0 || a.right > innerWidth || controls.slice(i + 1).some(b =>
      a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top))
      throw Error("预览控件重叠或溢出");
  }
  const panel = document.querySelector("aside");
  const grid = document.getElementById("looks");
  const cards = [...grid.querySelectorAll("label.look")];
  const codes = ["W01", "C02", "S03"];
  if (cards.length !== 3 || grid.querySelector(".radio") || getComputedStyle(grid).display !== "grid" ||
      !cards.every((card, index) => card.offsetTop === cards[0].offsetTop &&
        (!index || card.offsetLeft > cards[index - 1].offsetLeft) &&
        card.control?.type === "radio" && card.querySelector("canvas.thumb")?.offsetWidth > 0 &&
        card.querySelector(".film-code")?.innerText === codes[index])) throw Error("胶片三列缩略图");
  const page = document.scrollingElement;
  if (page.scrollHeight > innerHeight || page.scrollWidth > innerWidth || panel.scrollWidth > panel.clientWidth ||
      panel.getBoundingClientRect().bottom > innerHeight + 1) throw Error("页面溢出");
  panel.scrollTop = panel.scrollHeight;
  if ((innerHeight <= 400 || innerWidth <= 740) && !panel.scrollTop) throw Error("面板无法独立滚动");
  if (scrollY || document.querySelector("footer").getBoundingClientRect().bottom > innerHeight + 1)
    throw Error("面板底部不可达");
  panel.scrollTop = 0;
}

async function exercise() {
  const $ = id => document.getElementById(id);
  async function until(fn, stage) {
    const end = performance.now() + 10000;
    while (!fn()) {
      if (performance.now() > end) throw Error("等待超时：" + stage + " " + JSON.stringify({
        url: location.href, status: $("status")?.textContent, name: $("name")?.textContent,
        dimensions: $("dimensions")?.textContent, preview: [$("preview")?.width, $("preview")?.height],
        saveDisabled: $("save")?.disabled, compareDisabled: $("compare")?.disabled
      }));
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  }
  const check = (ok, message) => { if (!ok) throw Error(message); };
  let download;
  HTMLAnchorElement.prototype.click = function () { download = this.href; };
  async function exported(format, width, height) {
    download = null;
    $("format").value = format;
    $("save").click();
    await until(() => download, "导出 " + format);
    const out = await (await fetch(download)).blob();
    const bitmap = await createImageBitmap(out);
    check(out.type === "image/" + format && bitmap.width === width && bitmap.height === height, "原尺寸导出");
    return bitmap;
  }
  const choices = [...$("samples").children];
  const ready = () => !$("save").disabled && !$("compare").disabled && choices.every(b => b.ariaBusy === "false");
  const active = () => choices.filter(b => b.ariaPressed === "true").map(b => b.dataset.sample).join();
  const read = (canvas, x = 0, y = 0) => canvas.getContext("2d").getImageData(x,y,1,1).data;
  const thumb = document.querySelector(".thumb");
  function choose(index) {
    const previous = $("preview");
    choices[index].click();
    check(choices[index].ariaBusy === "true" && $("preview") === previous, "等待时保留预览");
  }
  await until(ready, "默认样片");
  check(choices.map(b => b.textContent).join() === "人像肤色,日落街景,暗调夜景", "样片按钮");
  check(active() === "sunset" && $("name").textContent === "日落街景" &&
    $("dimensions").textContent === "1800 × 900" && $("preview").width === 1500 && read(thumb)[0] > 180, "默认日落");
  (await exported("jpeg", 1800, 900)).close();
  choose(0);
  await until(ready, "切换人像");
  check(active() === "portrait" && $("name").textContent === "人像肤色" && read(thumb)[0] < 100 &&
    read(thumb)[2] > 120 && $("preview").height === 1500, "人像与缩略图");
  $("compare").focus();
  $("compare").dispatchEvent(new KeyboardEvent("keydown", {key:" "}));
  await until(() => read($("preview"))[0] === 40, "样片原图");
  $("compare").dispatchEvent(new KeyboardEvent("keyup", {key:" "}));
  await until(() => read($("preview"))[0] > 45, "样片调色");
  const portrait = await exported("png", 900, 1800);
  const tile = document.createElement("canvas");
  tile.getContext("2d").drawImage(portrait, 0, 0);
  portrait.close();
  const graded = read($("preview"));
  check(read(tile).every((v,i) => v === graded[i]), "样片导出调色像素");
  choose(2);
  await until(ready, "离线测试图");
  check(!active() && $("name").textContent === "Canvas 测试图" && $("status").textContent.includes("Canvas"), "离线来源");
  const chart = await exported("png", 1800, 1200);
  const probe = document.createElement("canvas");
  probe.width = chart.width;
  probe.height = chart.height;
  probe.getContext("2d").drawImage(chart, 0, 0);
  chart.close();
  check(read(probe, 160, 750)[0] - read(probe, 1060, 750)[0] > 170 &&
    read(probe, 160, 580)[2] - read(probe, 160, 580)[0] > 50 &&
    read(probe, 1690, 990)[0] - read(probe, 1220, 990)[0] > 40, "测试图中性色、蓝色与暗阶");
  function pick(file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    $("file").files = dt.files;
    $("file").dispatchEvent(new Event("change"));
  }
  const c = document.createElement("canvas");
  c.width = 1801;
  c.height = 93;
  const ctx = c.getContext("2d");
  ctx.fillStyle = "rgba(100,80,60,.5)";
  ctx.fillRect(0, 0, c.width, c.height);
  const source = ctx.getImageData(0, 0, 1, 1).data;
  const near = (value, expected, tolerance) => Math.abs(value - expected) <= tolerance;
  const blob = await new Promise(r => c.toBlob(r));
  choose(0);
  await until(() => window.portraitPaused, "等待被导入取代的样片");
  check(choices[0].ariaBusy === "true", "导入前样片仍在等待");
  pick(new File([blob], "test.png", {type:"image/png"}));
  await until(() => $("name").textContent === "test.png", "导入 PNG");
  check(ready() && !active() && choices.every(b => b.offsetWidth && !b.disabled), "导入后保留样片入口");
  const preview = $("preview");
  check(preview.width === 1500, "缩略预览尺寸");
  pick(new File(["broken"], "bad.png", {type:"image/png"}));
  await until(() => $("status").classList.contains("error"), "无效位图");
  check($("preview") === preview && $("name").textContent === "test.png", "保留上一张照片");
  document.querySelector('[value="silver"]').click();
  const strength = $("strength");
  strength.value = 15;
  strength.dispatchEvent(new Event("input"));
  strength.dispatchEvent(new MouseEvent("dblclick"));
  check(strength.value === "80" && $("value").textContent === "80%", "双击恢复强度");
  strength.value = 100;
  $("strength").dispatchEvent(new Event("input"));
  const pixel = () => preview.getContext("2d").getImageData(0, 0, 1, 1).data;
  const luminance = source[0] * .2126 + source[1] * .7152 + source[2] * .0722;
  const gray = Math.round((luminance - 128) * 1.18 + 130);
  const compare = $("compare");
  async function verifyView(original) {
    const label = original ? "原图预览" : "调色预览";
    check(compare.getAttribute("aria-pressed") === String(original) && $("viewLabel").textContent === label, label);
    await until(() => pixel().every((value, index) => index === 3 ? value === source[3] :
      near(value, original ? source[index] : gray, 2)), label);
  }
  await verifyView(false);
  const pointer = (target, type) => target.dispatchEvent(new PointerEvent(type, {pointerId:7, isPrimary:true}));
  for (const end of ["pointerup", "pointercancel", "lostpointercapture"]) {
    pointer(compare, "pointerdown");
    await verifyView(true);
    pointer(end === "lostpointercapture" ? compare : window, end);
    await verifyView(false);
  }
  compare.focus();
  for (const key of [" ", "Enter"]) {
    compare.dispatchEvent(new KeyboardEvent("keydown", {key}));
    compare.dispatchEvent(new KeyboardEvent("keydown", {key, repeat:true}));
    await verifyView(true);
    compare.dispatchEvent(new KeyboardEvent("keyup", {key}));
    await verifyView(false);
  }
  pointer(compare, "pointerdown");
  await verifyView(true);
  for (const format of ["png", "jpeg"]) {
    const bitmap = await exported(format, 1801, 93);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(bitmap, 0, 0);
    const [r,g,b,a] = ctx.getImageData(0, 0, 1, 1).data;
    const png = format === "png";
    const expected = png ? gray : gray * source[3] / 255 + 255 - source[3];
    check([r,g,b].every(v => near(v, expected, png ? 2 : 4)) && a === (png ? source[3] : 255),
      format + " 导出颜色与透明度：" + [r,g,b,a] + "，预期灰度 " + expected);
    bitmap.close();
  }
  pointer(window, "pointerup");
  await verifyView(false);
  choose(2);
  await until(ready, "导入后切换至缺少 CORS 的样片");
  check($("preview") !== preview && $("name").textContent === "Canvas 测试图" && !active(), "跨域受限时回退");
  (await exported("jpeg", 1800, 1200)).close();
  return "file:// 样片、导入、错误恢复、原图对比、原尺寸 PNG/JPG 导出通过";
}
async function run() {
  const exe = process.env.CHROME_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe";
  const profile = await mkdtemp(path.join(tmpdir(), "camera-smoke-"));
  const chrome = spawn(exe, ["--headless", "--disable-gpu", "--disable-background-networking",
    "--user-data-dir=" + profile, "--remote-debugging-port=0", "about:blank"],
    {windowsHide:true, stdio:["ignore","ignore","pipe"]});
  const closed = new Promise(resolve => chrome.once("close", resolve));
  let socket;
  let stage = "Chromium startup", timer;
  const interrupted = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error("Chrome smoke timeout during " + stage)), 45000);
    closed.then(code => reject(Error("Chromium closed during " + stage + " (exit " + code + ")")));
  });
  async function testPage() {
    const endpoint = await new Promise((resolve, reject) => {
      let log = "";
      chrome.once("error", reject);
      chrome.once("exit", () => reject(Error("Chromium exited before debugger startup. " + log.slice(-1000))));
      chrome.stderr.on("data", chunk => {
        log += chunk;
        const match = log.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match) resolve(new URL(match[1]).origin.replace("ws:", "http:"));
      });
    });
    stage = "DevTools connection";
    const tabs = await (await fetch(endpoint + "/json/list", {signal:AbortSignal.timeout(5000)})).json();
    socket = new WebSocket(tabs.find(t => t.type === "page").webSocketDebuggerUrl);
    const disconnected = new Promise((_, reject) => socket.addEventListener("close",
      () => reject(Error("DevTools disconnected during " + stage)), {once:true}));
    return Promise.race([disconnected, inspect()]);
  }
  async function inspect() {
    await once(socket, "open");
    let seq = 0;
    const pending = new Map(), requests = [];
    let nightRequests = 0, portraitRequests = 0;
    const urls = ["1788376232072-89c763e06919", "1500648767791-00dcc994a43e", "1601042879364-f3947d3f9c16"]
      .map(id => "https://images.unsplash.com/photo-" + id + "?fm=jpg&fit=max&w=1800&h=1800&q=85");
    let onLoad;
    const loaded = new Promise(resolve => { onLoad = resolve; });
    socket.addEventListener("message", e => {
      const m = JSON.parse(e.data);
      if (m.method === "Page.loadEventFired") onLoad();
      if (m.method === "Network.requestWillBeSent") requests.push(m.params.request.url);
      if (m.method === "Fetch.requestPaused") {
        const {requestId, request} = m.params;
        const index = urls.indexOf(request.url);
        if (index === 1 && ++portraitRequests === 2) {
          // Local import should abort this paused request.
          call("Runtime.evaluate", {expression:"window.portraitPaused = true"});
          return;
        }
        const failure = index === 2 ? ++nightRequests : 0;
        const responseHeaders = [{name:"Content-Type", value:"image/png"}];
        if (failure !== 2) responseHeaders.push({name:"Access-Control-Allow-Origin", value:"*"});
        call("Fetch.fulfillRequest", {requestId, responseCode:failure === 1 ? 503 : 200,
          body:fixtures[index] || fixtures[0], responseHeaders});
      }
      if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    });
    const call = (method, params = {}) => new Promise((resolve, reject) => {
      pending.set(++seq, m => m.error ? reject(Error(m.error.message)) : resolve(m.result));
      socket.send(JSON.stringify({id:seq, method, params}));
    });
    await call("Network.enable");
    await call("Network.setCacheDisabled", {cacheDisabled:true});
    await call("Page.enable");
    const fixtures = await evaluate(() => [[1800,900,"#d65420"], [900,1800,"#285ac8"]].map(([w,h,color]) => {
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, w, h);
      return canvas.toDataURL().split(",")[1];
    }));
    await call("Fetch.enable", {patterns:[{urlPattern:"https://images.unsplash.com/*"}]});
    stage = "page navigation";
    const navigation = await call("Page.navigate", {url:pathToFileURL(path.join(__dirname,"index.html")).href});
    if (navigation.errorText) throw Error(navigation.errorText);
    await loaded;
    async function evaluate(fn) {
      const result = await call("Runtime.evaluate", {expression:"(" + fn + ")()", awaitPromise:true, returnByValue:true});
      assert.ok(!result.exceptionDetails, stage + ": " + result.exceptionDetails?.exception?.description);
      return result.result.value;
    }
    stage = "Camera exercise";
    const summary = await evaluate(exercise);
    for (const [width, height] of [[1280, 800], [1024, 320], [375, 568]]) {
      stage = "layout " + width + "x" + height;
      await call("Emulation.setDeviceMetricsOverride", {width, height, deviceScaleFactor:1, mobile:width <= 740});
      await evaluate(checkLayout);
    }
    assert.deepEqual(requests.filter(url => /^https?:/.test(url)), [...urls, urls[1], urls[2]], "只允许固定样片请求");
    console.log(summary);
  }
  try {
    await Promise.race([testPage(), interrupted]);
  } finally {
    clearTimeout(timer);
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({id:0, method:"Browser.close"}));
    } else {
      chrome.kill();
    }
    const killTimer = setTimeout(() => chrome.kill(), 3000);
    await closed;
    clearTimeout(killTimer);
    // Remove only an empty directory. Populated profiles require manual cleanup.
    try { await rmdir(profile); }
    catch (err) {
      if (err.code !== "ENOENT") console.warn("请手动清理本次 Chrome 临时目录：" + profile, err.code);
    }
  }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
