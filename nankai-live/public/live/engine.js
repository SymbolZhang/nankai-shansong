// 服务端传入预编译的 WebAssembly.Module，浏览器用同一份 WASM 在本地预览路线。
export function createEngine(module, graph) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const noFile = () => 8;
  const instance = new WebAssembly.Instance(module, {
    wasi_snapshot_preview1: { fd_close: noFile, fd_seek: noFile, fd_write: noFile }
  });
  const { memory, _initialize, alloc, run } = instance.exports;
  _initialize();
  function execute(data) {
    const input = encoder.encode(JSON.stringify(data));
    const ptr = alloc(input.length + 1) >>> 0;
    const target = new Uint8Array(memory.buffer, ptr, input.length + 1);
    target.set(input);
    target[input.length] = 0;
    const start = run(ptr) >>> 0;
    const output = new Uint8Array(memory.buffer);
    const end = output.indexOf(0, start);
    if (!start || end < 0) throw Error("引擎未返回有效结果");
    return JSON.parse(decoder.decode(output.subarray(start, end)));
  }
  const { nodes, edges, pois } = graph;
  const status = execute({ op: "init", campus: { nodes, edges, pois } });
  if (!status.ready) throw Error(status.error);
  return execute;
}
