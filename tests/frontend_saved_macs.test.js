"use strict";

const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "..", "src", "frontend", "app.js"),
  "utf8"
);

const storage = new Map();
let idCounter = 0;

const context = {
  console,
  location: { pathname: "/" },
  navigator: {},
  window: {
    clearTimeout,
    setTimeout,
    crypto: {
      randomUUID: () => "test-id-" + (++idCounter)
    },
    localStorage: {
      getItem: (key) => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => storage.set(key, String(value)),
      removeItem: (key) => storage.delete(key)
    },
    addEventListener: () => undefined
  },
  document: {
    addEventListener: () => undefined,
    readyState: "loading"
  }
};

vm.createContext(context);
vm.runInContext(source, context, { filename: "frontend/app.js" });

test("saved MAC entries keep the typed display and normalize the suffix", () => {
  const entry = context.sanitizeSavedMac({
    display: " a1:b2 ",
    note: "  客厅电视  "
  });
  assert.equal(entry.display, "a1:b2");
  assert.equal(entry.normalized, "A1B2");
  assert.equal(entry.note, "客厅电视");
  assert.equal(entry.name, "");
  assert.equal(entry.lastSeenIp, "");
  assert.equal(entry.lastSeenAt, 0);
  assert.ok(entry.id);
});

test("device names trim, cap at the limit, and default empty", () => {
  const named = context.sanitizeSavedMac({
    display: "A1B2",
    name: "  客厅电视  "
  });
  assert.equal(named.name, "客厅电视");

  const long = context.sanitizeSavedMac({
    display: "A1B2",
    name: "名".repeat(80)
  });
  assert.equal(long.name.length, context.SAVED_NAME_LIMIT);
  assert.equal(context.SAVED_NAME_LIMIT, 50);
  assert.equal(context.SAVED_NAME_FALLBACK, "未命名设备");
});

test("old saved data without a name migrates without losing entries", () => {
  const legacy = [{
    id: "legacy-id",
    display: "A1-B2",
    normalized: "A1B2",
    note: "旧数据",
    lastSeenIp: "192.0.2.10",
    lastSeenAt: 1700000000000,
    createdAt: 1600000000000,
    updatedAt: 1600000000000
  }];
  storage.set(
    context.SAVED_MACS_KEY,
    JSON.stringify({ version: 1, items: legacy })
  );

  const entries = context.readSavedMacs();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, "legacy-id");
  assert.equal(entries[0].name, "");
  assert.equal(entries[0].note, "旧数据");
  assert.equal(entries[0].lastSeenIp, "192.0.2.10");
  assert.equal(entries[0].lastSeenAt, 1700000000000);
  assert.equal(context.savedDeviceName(entries[0]), "未命名设备");
  assert.equal(context.savedDeviceLabel(entries[0]), "旧数据");
});

test("saved MACs display as readable dashed pairs", () => {
  const suffix = context.sanitizeSavedMac({ display: "a1:b2" });
  assert.equal(context.formatSavedMacSuffix(suffix), "A1-B2");
  assert.equal(context.formatSavedFullMac(suffix), "");

  suffix.lastSeenFullMac = "0242AC11A1B2";
  assert.equal(context.formatSavedMacSuffix(suffix), "A1-B2");
  assert.equal(context.formatSavedFullMac(suffix), "02-42-AC-11-A1-B2");
  assert.equal(context.formatMacDisplay("AABB"), "AA-BB");
  assert.equal(context.formatMacDisplay("02-42-AC-11-A1-B2"), "02-42-AC-11-A1-B2");
});

test("editing only the name keeps the cached last-seen data", () => {
  const item = context.sanitizeSavedMac({
    display: "A1B2",
    id: "keep-last-seen",
    name: "旧名字",
    note: "打印机"
  });
  item.lastSeenIp = "192.0.2.10";
  item.lastSeenFullMac = "0242AC11A1B2";
  item.lastSeenRange = "192.0.2.0/24";
  item.lastSeenAt = 1700000000000;

  const updated = context.updateSavedEntry(item, {
    name: "新名字",
    display: "a1:b2",
    normalized: "A1B2",
    note: "打印机"
  }, 1800000000000);

  assert.equal(updated.name, "新名字");
  assert.equal(updated.lastSeenIp, "192.0.2.10");
  assert.equal(updated.lastSeenFullMac, "0242AC11A1B2");
  assert.equal(updated.lastSeenAt, 1700000000000);
  assert.equal(updated.createdAt, item.createdAt);
  assert.equal(updated.updatedAt, 1800000000000);

  const moved = context.updateSavedEntry(item, {
    name: "新名字",
    display: "C3D4",
    normalized: "C3D4",
    note: "打印机"
  }, 1800000000000);
  assert.equal(moved.lastSeenIp, "");
  assert.equal(moved.lastSeenAt, 0);
  assert.equal(moved.name, "新名字");
});

test("creating an entry stores the optional name", () => {
  const created = context.createSavedEntry({
    name: "财务打印机",
    display: "C3-D4",
    normalized: "C3D4",
    note: "二楼"
  }, "new-id", 1700000000000);
  assert.equal(created.name, "财务打印机");
  assert.equal(created.display, "C3-D4");
  assert.equal(created.note, "二楼");
  assert.equal(created.id, "new-id");
});

test("saved MAC entries reject invalid suffixes and cap the note", () => {
  assert.equal(context.sanitizeSavedMac({ display: "ZZZZ" }), null);
  assert.equal(context.sanitizeSavedMac({ display: "A1" }), null);
  assert.equal(context.sanitizeSavedMac(null), null);

  const entry = context.sanitizeSavedMac({
    display: "A1B2",
    note: "x".repeat(150)
  });
  assert.equal(entry.note.length, context.SAVED_NOTE_LIMIT);
});

test("reading saved MACs drops duplicates, invalid entries, and excess items", () => {
  const items = [
    { display: "A1-B2", note: "first" },
    { display: "A1B2", note: "duplicate" },
    { display: "C3D4" },
    { display: "not-a-mac" }
  ];
  for (let index = 0; index < 260; index += 1) {
    items.push({ display: (0x1000 + index).toString(16).toUpperCase() });
  }
  storage.set(
    context.SAVED_MACS_KEY,
    JSON.stringify({ version: 1, items })
  );

  const entries = context.readSavedMacs();
  assert.equal(entries.length, context.SAVED_MACS_LIMIT);
  assert.equal(entries[0].normalized, "A1B2");
  assert.equal(entries[0].note, "first");
  assert.equal(new Set(entries.map((entry) => entry.normalized)).size, entries.length);
});

test("the full 200-entry saved MAC limit persists and reads back", () => {
  const items = [];
  for (let index = 0; index < context.SAVED_MACS_LIMIT; index += 1) {
    items.push(context.sanitizeSavedMac({
      display: (0x2000 + index).toString(16).toUpperCase(),
      note: "device-" + index
    }));
  }
  assert.equal(items.length, 200);
  assert.equal(context.persistSavedMacs(items), true);
  assert.equal(context.state.savedMacs.length, 200);

  const stored = JSON.parse(storage.get(context.SAVED_MACS_KEY));
  assert.equal(stored.items.length, 200);
  assert.equal(context.readSavedMacs().length, 200);
});

test("persisting saved MACs writes a versioned payload and updates state", () => {
  const entry = context.sanitizeSavedMac({ display: "C3D4", note: "打印机" });
  assert.equal(context.persistSavedMacs([entry]), true);
  assert.equal(context.state.savedMacs.length, 1);

  const stored = JSON.parse(storage.get(context.SAVED_MACS_KEY));
  assert.equal(stored.version, 1);
  assert.equal(stored.items[0].normalized, "C3D4");
  assert.equal(stored.items[0].note, "打印机");
});

test("matching saved MACs returns every device with the same suffix", () => {
  const entry = context.sanitizeSavedMac({ display: "A1:B2" });
  const devices = [
    {
      interface: "eth1",
      scan_range: "10.0.0.0/24",
      ip: "10.0.0.5",
      mac: "02-42-AC-11-A1-B2",
      state: "REACHABLE"
    },
    {
      interface: "eth2",
      scan_range: "10.1.0.0/24",
      ip: "10.1.0.9",
      mac: "02-42-AC-22-A1-B2",
      state: "STALE"
    },
    {
      interface: "eth1",
      scan_range: "10.0.0.0/24",
      ip: "10.0.0.7",
      mac: "02-42-AC-11-99-99",
      state: "REACHABLE"
    }
  ];

  const matches = context.matchSavedMac(entry, devices);
  assert.equal(matches.length, 2);
  assert.deepEqual(matches.map((device) => device.ip), ["10.0.0.5", "10.1.0.9"]);
  assert.equal(context.matchSavedMac(entry, []).length, 0);
});

test("a cached full MAC breaks a suffix tie", () => {
  const entry = context.sanitizeSavedMac({ display: "A1B2" });
  entry.lastSeenFullMac = "0242AC22A1B2";
  const devices = [
    { ip: "10.0.0.5", mac: "02-42-AC-11-A1-B2" },
    { ip: "10.1.0.9", mac: "02-42-AC-22-A1-B2" }
  ];

  const matches = context.matchSavedMac(entry, devices);
  assert.equal(matches[0].ip, "10.1.0.9");
});

test("saved MAC status distinguishes online, recent, and missing devices", () => {
  assert.equal(context.savedMacStatus([{ state: "REACHABLE" }]).label, "在线");
  assert.equal(context.savedMacStatus([{ state: "LOCAL" }]).label, "在线");
  assert.equal(context.savedMacStatus([{ state: "STALE" }]).label, "近期");
  assert.equal(context.savedMacStatus([]).label, "离线");
});

test("merging a device scan fills last-seen fields without touching name or note", () => {
  const entry = context.sanitizeSavedMac({
    display: "A1B2",
    name: "客厅电视",
    note: "电视盒子"
  });
  context.state.savedMacs = [entry];
  const devices = [{
    interface: "eth1",
    scan_range: "10.0.0.0/24",
    ip: "10.0.0.5",
    mac: "02-42-AC-11-A1-B2",
    state: "REACHABLE"
  }];

  assert.equal(context.mergeSavedMacLastSeen(devices), true);
  assert.equal(context.state.savedMacs[0].lastSeenIp, "10.0.0.5");
  assert.equal(context.state.savedMacs[0].lastSeenFullMac, "0242AC11A1B2");
  assert.equal(context.state.savedMacs[0].lastSeenRange, "10.0.0.0/24");
  assert.ok(context.state.savedMacs[0].lastSeenAt > 0);
  assert.equal(context.state.savedMacs[0].name, "客厅电视");
  assert.equal(context.state.savedMacs[0].note, "电视盒子");
  context.flushSavedMacsWrite();
});

test("the saved MAC limit and text limits stay at the agreed values", () => {
  assert.equal(context.SAVED_MACS_LIMIT, 200);
  assert.equal(context.SAVED_NAME_LIMIT, 50);
  assert.equal(context.SAVED_NOTE_LIMIT, 100);
  assert.equal(context.SAVED_MACS_KEY, "networkLocator.savedMacs.v1");
});

test("the app starts on the 我的设备 view", () => {
  assert.equal(context.VIEW_SAVED, "saved");
  assert.equal(context.VIEW_DEVICES, "devices");
  assert.equal(context.state.activeView, "saved");
});

test("the add-MAC dialog rejects non 4-digit-hex input", () => {
  const rejected = [
    "213321",
    "ABCDE",
    "GGGG",
    "A1 2",
    "A1-B2-C3",
    "A1B",
    "AA-BBB"
  ];
  for (const value of rejected) {
    const parsed = context.parseSavedMacInput(value);
    assert.equal(parsed.normalized, "", value);
    assert.equal(
      parsed.error,
      context.SAVED_MAC_INVALID_MESSAGE,
      value
    );
    assert.equal(context.sanitizeSavedMac({ display: value }), null, value);
  }
  assert.equal(
    context.SAVED_MAC_INVALID_MESSAGE,
    "请输入 4 位十六进制，例如 AA-BB / AA:BB / AABB"
  );
  assert.equal(context.parseSavedMacInput("").error, "请输入 MAC 后四位。");
});

test("AA-BB, AA:BB and AABB are accepted in either case", () => {
  const cases = [
    ["AA-BB", "AABB"],
    ["aa-bb", "AABB"],
    ["AA:BB", "AABB"],
    ["aa:bb", "AABB"],
    ["AABB", "AABB"],
    ["a1b2", "A1B2"],
    [" A1:B2 ", "A1B2"]
  ];
  for (const [input, normalized] of cases) {
    const parsed = context.parseSavedMacInput(input);
    assert.equal(parsed.error, "", input);
    assert.equal(parsed.normalized, normalized, input);
    assert.ok(context.sanitizeSavedMac({ display: input }), input);
  }
});

test("duplicate saved MACs are intercepted but editing keeps the same entry", () => {
  const items = [
    context.sanitizeSavedMac({ display: "A1B2", id: "one" }),
    context.sanitizeSavedMac({ display: "C3D4", id: "two" })
  ];
  assert.equal(context.savedMacDuplicate("A1B2", items, "two"), true);
  assert.equal(context.savedMacDuplicate("A1B2", items, "one"), false);
  assert.equal(context.savedMacDuplicate("FFFF", items, "one"), false);
});

test("deleting a saved device asks for confirmation and removes only that entry", () => {
  const first = context.sanitizeSavedMac({
    display: "A1B2",
    note: "客厅电视",
    id: "delete-me"
  });
  const second = context.sanitizeSavedMac({
    display: "C3D4",
    note: "打印机",
    id: "keep-me"
  });
  assert.equal(
    context.savedDeviceDeleteMessage(first),
    "确定删除「客厅电视」吗？删除后需重新添加。"
  );
  assert.equal(
    context.savedDeviceDeleteMessage(
      context.sanitizeSavedMac({ display: "A1B2", id: "no-note" })
    ),
    "确定删除「A1B2」吗？删除后需重新添加。"
  );
  const remaining = context.removeSavedMac([first, second], "delete-me");
  assert.deepEqual(remaining.map((entry) => entry.id), ["keep-me"]);
  assert.deepEqual(
    context.removeSavedMac([first, second], "missing").map((entry) => entry.id),
    ["delete-me", "keep-me"]
  );
});

test("the saved device list has six aligned header columns and icon actions", () => {
  const html = fs.readFileSync(
    path.join(__dirname, "..", "src", "frontend", "index.html"),
    "utf8"
  );
  assert.match(html, /id="savedDevicesHeader"/);
  const labels = ["设备名称", "MAC 地址", "当前 IP", "用途", "状态", "操作"];
  for (const label of labels) {
    assert.ok(
      html.includes(`>${label}<`),
      `missing saved device header label: ${label}`
    );
  }
  assert.ok(!html.includes("最后发现</span>"));
  assert.ok(html.includes('id="savedNameInput"'));
  assert.ok(html.includes('id="savedViewName"'));
  assert.ok(html.includes('maxlength="50"'));

  const rowSource = context.createSavedDeviceRow.toString();
  assert.match(rowSource, /saved-device-name/);
  assert.match(rowSource, /saved-device-mac/);
  assert.match(rowSource, /saved-device-action/);
  assert.match(rowSource, /saved-device-delete/);
  assert.match(rowSource, /aria-label/);
  assert.match(rowSource, /data-tooltip/);
  assert.match(rowSource, /bindTooltipTarget/);
  assert.match(rowSource, /M4 7h16/);
});

test("the saved device dialog switches its accessible label and shows new fields", () => {
  const html = fs.readFileSync(
    path.join(__dirname, "..", "src", "frontend", "index.html"),
    "utf8"
  );
  for (const id of [
    "savedViewName",
    "savedViewNote",
    "savedViewMac",
    "savedViewFullMac",
    "savedViewIp",
    "savedViewLastSeen"
  ]) {
    assert.ok(html.includes(`id="${id}"`), "missing detail field: " + id);
  }
  assert.ok(html.includes(">设备名称<"));
  assert.ok(html.includes(">完整 MAC<"));
  assert.ok(html.includes(">设备详情<"));
  assert.match(
    context.openSavedDeviceDialog.toString(),
    /aria-labelledby/
  );
  assert.match(
    context.openSavedDeviceDialog.toString(),
    /savedDialogTitle.*savedFormTitle|savedFormTitle.*savedDialogTitle/
  );
});

test("the saved device header and rows share a sticky grid layout", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "src", "frontend", "styles.css"),
    "utf8"
  );
  const headerRule = css.match(/\.saved-device-header\s*\{[^}]*\}/);
  const rowRule = css.match(/\.saved-device-row\s*\{[^}]*\}/);
  assert.ok(headerRule, "missing saved-device-header rule");
  assert.ok(rowRule, "missing saved-device-row rule");

  const headerColumns = headerRule[0].match(/grid-template-columns:\s*([^;]+);/);
  const rowColumns = rowRule[0].match(/grid-template-columns:\s*([^;]+);/);
  assert.ok(headerColumns && rowColumns, "missing grid columns");
  assert.equal(headerColumns[1].trim(), rowColumns[1].trim());
  assert.match(headerRule[0], /position:\s*sticky/);
  assert.match(headerRule[0], /top:\s*0/);

  const actionsRule = css.match(/\.saved-device-actions\s*\{[^}]*\}/);
  assert.ok(actionsRule);
  assert.match(actionsRule[0], /justify-content:\s*center/);
  assert.match(css, /\.saved-device-delete\s*\{[^}]*color:\s*var\(--danger\)/);
});

test("the sidebar suffix label is merged into one title row", () => {
  const html = fs.readFileSync(
    path.join(__dirname, "..", "src", "frontend", "index.html"),
    "utf8"
  );
  assert.ok(html.includes("MAC 后缀四位定位"));
  assert.ok(html.includes('id="addSuffixButton"'));
  assert.ok(!html.includes('<label class="field-label" for="macSuffix">'));
  assert.ok(html.includes('aria-label="MAC 后缀四位"'));
});
