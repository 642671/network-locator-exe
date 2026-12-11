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
  assert.equal(entry.lastSeenIp, "");
  assert.equal(entry.lastSeenAt, 0);
  assert.ok(entry.id);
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

test("merging a device scan fills last-seen fields for saved MACs", () => {
  const entry = context.sanitizeSavedMac({ display: "A1B2" });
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
  context.flushSavedMacsWrite();
});

test("the saved MAC limit and note limit stay at the agreed values", () => {
  assert.equal(context.SAVED_MACS_LIMIT, 200);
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

test("the saved device list has a header row and a delete action", () => {
  const html = fs.readFileSync(
    path.join(__dirname, "..", "src", "frontend", "index.html"),
    "utf8"
  );
  assert.match(html, /id="savedDevicesHeader"/);
  for (const label of ["设备", "当前 IP", "状态", "最后发现", "操作"]) {
    assert.ok(
      html.includes(`>${label}<`),
      `missing saved device header label: ${label}`
    );
  }
  assert.match(context.createSavedDeviceRow.toString(), /saved-device-delete/);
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
