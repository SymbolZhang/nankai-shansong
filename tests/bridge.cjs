// node tests/bridge.cjs。用浏览器实际加载的 JS、WASM 和八里台路网，不需要安装 npm 包。
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
globalThis.window = globalThis;
require("../web/bridge.js");

const read = file => readFileSync(resolve(__dirname, "..", file));
const bytes = read("web/engine.wasm");
const campus = JSON.parse(read("data/campus.json").toString("utf8"));
const { nodes, edges, pois } = campus;
const init = { op: "init", campus, seed: 2026 };

function checkMap(run) {
  // 基于坐标核对每一条返回的折线，防止前端收到反向路线、直线穿楼或畸形点。
  const edgeKey = (a, b) => a.join(",") + "/" + b.join(",");
  const roads = new Set();
  for (const [a, b] of edges) {
    roads.add(edgeKey(nodes[a], nodes[b]));
    roads.add(edgeKey(nodes[b], nodes[a]));
  }
  let pairs = 0;
  for (const [from, poi] of pois.entries()) {
    assert.ok(run({ op: "search", q: poi.name }).ids.includes(from), poi.name);
    for (let to = 0; to < from; to++) {
      const { route, distance } = run({ op: "route", from, to });
      const reverse = run({ op: "route", from: to, to: from });
      assert.deepEqual(route[0], nodes[poi.node]);
      assert.deepEqual(route.at(-1), nodes[pois[to].node]);
      assert.ok(Math.abs(distance - reverse.distance) < 1e-6);
      let length = 0;
      for (let i = 1; i < route.length; i++) {
        const a = route[i - 1], b = route[i];
        assert.ok(roads.has(edgeKey(a, b)), "路线中存在路网以外的边");
        length += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
      assert.ok(Math.abs(length - distance) < 1e-6);
      pairs++;
    }
  }
  console.log(`地图通过：${nodes.length} 个节点，${pois.length} 个站点，${pairs} 对双向路线`);
}

function checkActions(run, initial) {
  const id = initial.offers[0].id;
  const preview = run({ op: "preview", id });
  assert.ok(preview.route.length >= 2);
  assert.deepEqual(run({ op: "state" }), initial, "预览不应改变调度状态");
  run({ op: "online", value: false });
  assert.ok(run({ op: "accept", id }).error);
  run({ op: "online", value: true });
  const me = run({ op: "accept", id }).riders[0];
  assert.deepEqual(me.route, preview.route);
  assert.ok(run({ op: "accept", id }).error, "重复抢单应失败");
  const moved = run({ op: "tick", dt: 0.5 }).riders[0];
  assert.ok(moved.distance < me.distance);
  const delivered = run({ op: "tick", dt: me.eta });
  assert.equal(delivered.history[0].id, id);
  assert.equal(delivered.riders[0].income, initial.offers[0].fee);
  const custom = run({ op: "generate", from: initial.offers[0].from, to: initial.offers[0].to });
  assert.ok(custom.offers.some(order => order.id === custom.id));
  assert.ok(!run({ op: "skip", id: custom.id }).offers.some(order => order.id === custom.id));

  // 大的 UTF-8 请求可触发 memory.grow。读取结果时须重新获取 WASM 内存视图。
  const q = pois[0].name;
  const query = { op: "search", q };
  assert.deepEqual(run({ ...query, padding: "八".repeat(2_000_000) }), run(query));
  assert.deepEqual(run(init), initial);
  console.log("交互通过：预览、暂停与恢复接单、重复抢单、移动、结算、自选站点、跳过和长文本");
}

function checkSimulation(run, initial) {
  // 与 tests/engine.cpp 保持相同种子、决策规则和时间步，便于对照原生版。
  let state = initial;
  for (let frame = 0; frame < 600; frame++) {
    const { riders, offers, generated, expired } = state;
    const active = offers.concat(riders.flatMap(rider => rider.orders));
    const done = riders.reduce((n, rider) => n + rider.count, 0);
    assert.equal(new Set(active.map(order => order.id)).size, active.length);
    assert.equal(active.length + done + expired, generated);
    assert.ok(riders.every(rider => rider.orders.length <= 3));
    if (riders[0].orders.length < 3) {
      assert.deepEqual(run({ op: "accept", id: offers[0].id, silent: true }), {});
    }
    state = run({ op: "tick", dt: 42.5 });
  }
  assert.ok(state.riders[0].count > 0 && state.history.length <= 50);
  console.log(`模拟通过：600 步，共生成 ${state.generated} 单，玩家送达 ${state.riders[0].count} 单`);
}

async function main() {
  const run = await window.loadEngine(bytes);
  const other = await window.loadEngine(bytes);
  const initial = run(init);
  assert.equal(initial.error, undefined);
  assert.equal(initial.riders.length, 5);
  assert.equal(initial.offers.length, 8);
  assert.ok(other({ op: "state" }).error, "两个实例应相互独立");
  assert.deepEqual(other(init), initial);
  checkMap(run);
  checkActions(run, initial);
  checkSimulation(run, initial);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
