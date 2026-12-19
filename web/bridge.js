// 每次调用 loadEngine 会创建独立实例。WASM 字节由页面提供，无需网络请求。
window.loadEngine = async function loadEngine(bytes) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  // C++ 标准库带入了文件描述符接口。模拟器不使用文件，统一返回 WASI_BADF。
  const noFile = () => 8;
  const { instance } = await WebAssembly.instantiate(bytes, {
    wasi_snapshot_preview1: { fd_close: noFile, fd_seek: noFile, fd_write: noFile }
  });
  const { memory, _initialize, alloc, run } = instance.exports;
  _initialize();
  return function request(data) {
    const input = encoder.encode(JSON.stringify(data));
    const ptr = alloc(input.length + 1) >>> 0;
    const target = new Uint8Array(memory.buffer, ptr, input.length + 1);
    target.set(input);
    target[input.length] = 0;
    const start = run(ptr) >>> 0;
    // run 可能触发 memory.grow，使之前的 TypedArray 失效。
    const output = new Uint8Array(memory.buffer);
    const end = output.indexOf(0, start);
    if (!start || end < 0) throw new Error("引擎未返回有效结果");
    return JSON.parse(decoder.decode(output.subarray(start, end)));
  };
};
