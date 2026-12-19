# 南开闪送

在南开大学八里台校区的路网上，试试同时送三份外卖。贪心地去最近的食堂，和先送掉快超时的那一单，哪种安排更合算？

[打开联机骑手站](https://symbolzhang-nankai-shansong.ms.show/) · [下载单机版 HTML](https://github.com/SymbolZhang/nankai-shansong/raw/refs/heads/main/南开闪送.html) · [地图数据](docs/地图数据.md) · [算法说明](docs/算法.md)

![南开闪送联机版，抢单大厅与八里台校园内的多名模拟配送骑手](docs/联机-多人地图.png)

这是一个数据结构课程项目。C++17 引擎编译为 WebAssembly，负责订单生成、站点搜索和配送路线规划。联机版的骑手由参与者注册，订单与费用均为模拟，不发起真实交易，也不采集设备定位。

## 开始体验

| 版本 | 打开方式 | 适合做什么 |
| --- | --- | --- |
| 联机 | [进入骑手站](https://symbolzhang-nankai-shansong.ms.show/) | 和同学抢同一单、观察对方的配送轨迹、比较今日榜和总榜 |
| 单机 | 下载 [南开闪送.html](南开闪送.html) 后用浏览器打开 | 暂停、调速、重复演示，和四名模拟骑手竞争订单 |
| 自建 | 使用 Node.js 24 在本机启动 | 在独立空库里调试、导出统计、测试账号找回 |

**两人实验**　两名骑手分别注册，甲在“模拟下单”里选二食堂到主楼。两人在大厅找到同一张单并同时抢单。成功者沿蓝线移动，另一人可以从骑手榜打开对方的档案，查看配送轨迹。[查看完整演示步骤](docs/联机版演示.md)

<p align="center">
  <img src="docs/联机-手机配送.png" width="29%" alt="手机上的合单与取送顺序">
  <img src="docs/联机-骑手榜.png" width="29%" alt="骑手总榜">
  <img src="docs/联机-订单明细.png" width="29%" alt="订单时间线">
</p>

截图使用独立测试账号。联机站请使用化名，昵称、头像、注册时间、模拟位置与成绩公开。保管好自己的骑手码，换设备时可用它登录。项目管理员能查看订单明细，其他骑手仅能看到你主动公开的已完成订单。

## 在本机运行

```sh
git clone https://github.com/SymbolZhang/nankai-shansong.git
cd nankai-shansong
node nankai-live/portable/local.mjs
```

打开 [127.0.0.1:8783](http://127.0.0.1:8783/)。用第二个浏览器或无痕窗口注册另一名骑手。运行时只需要 Node.js 24，仓库随附编译好的 WASM。数据库和随机生成的本机管理码保存在 `nankai-live/.local/`，与线上站点隔离。[部署与管理说明](nankai-live/README.md)

## 算法在一次接单里做了什么

| 问题 | 做法 | 入口 |
| --- | --- | --- |
| 如何选出下一批取送点 | 两棵树状数组按时段和现有订单调整抽样权重 | [订单引擎](src/engine.cpp) |
| “公寓”能找到哪些站点 | 构建中文后缀索引，通过有序查找和哈希去重返回候选 | [检索与路网](src/engine.cpp) |
| 骑手如何沿路骑行 | 邻接表、二叉堆 Dijkstra、缓存最短路树，用栈还原路径 | [联机引擎](nankai-live/cpp/engine.cpp) |
| 三单一起送，应该先去哪儿 | 用位掩码记录取送状态，枚举先取后送的合法顺序。三单都未取餐时最多比较 90 种 | [路线搜索](docs/算法.md) |
| 两人同时抢单会怎样 | 根据订单归属和骑手路线版本执行条件更新，在同一事务中写入取送计划 | [接单事务](nankai-live/lib/dispatch/orders.mjs) |
| 骑手关掉页面后怎么办 | 服务端保存预计取送时刻，重新打开时按时间恢复状态，浏览器沿折线插值 | [联机客户端](nankai-live/public/live/client.js) |

## 路网和验证

从 [OpenStreetMap 快照](data/osm.json.gz) 提取 **472 个路网节点、556 条无向边和 61 个站点**。站点包含 4 个餐饮点、3 个校门和 54 个送达点。可以在 [建筑清单](data/buildings.csv)、[筛选记录](data/screening.csv) 和 [站点图层](data/stations.geojson) 里复核去留理由。路网是教学近似，未核实实际门禁、交通限制和路况，不适合真实导航。

```sh
# 在仓库根目录运行
python tools/osm_check.py
node tests/bridge.cjs
cd nankai-live
node --test tests/dispatch.test.mjs tests/portable.test.mjs
```

[原生测试](tests/engine.cpp) 用 Floyd–Warshall 复核 3,721 组有向站点距离。联机测试覆盖并发抢单、三单上限、排行榜、账号找回、导入回滚和重启持久化。修改源码后可参考[单机构建与实验](docs/单机版.md)、[界面设计](docs/界面设计.md)和[联机构建步骤](nankai-live/README.md)。

## 许可与致谢

- 原创代码按 [MIT](LICENSE) 许可发布。第三方 nlohmann/json 保留[原许可](src/json.LICENSE.MIT)。
- 地图数据 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，原始及派生地理数据库按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。[数据来源与分发说明](data/README.md)
- Codex 协助实现和测试，漫画骑手头像由图像生成工具辅助创作。
