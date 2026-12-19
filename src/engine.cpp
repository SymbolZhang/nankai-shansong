#include "engine.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
#include <deque>
#include <functional>
#include <limits>
#include <map>
#include <queue>
#include <random>
#include <stack>
#include <string>
#include <tuple>
#include <unordered_map>
#include <vector>

namespace {
using Json = nlohmann::json;
using std::string;
using std::vector;
constexpr int Capacity = 3;
constexpr int BoardLimit = 20;
constexpr double Speed = 4.0;  // 米/模拟秒
constexpr double Eps = 1e-7;
constexpr double Inf = std::numeric_limits<double>::infinity();

Json error(const string& message) { return {{"error", message}}; }

bool indexed(const Json& obj, const char* key, size_t size) {
    return obj.contains(key) && obj[key].is_number_integer()
        && obj[key] >= 0 && obj[key] < size;
}

struct Point { double x, y; };
Json xy(Point p) { return Json::array({p.x, p.y}); }

// 路网与最短路树。一个起点到所有站点只跑一次 Dijkstra。
class Roads {
    struct Tree {
        vector<double> dist;
        vector<int> parent;
        int settled = 0;
    };
    vector<vector<std::pair<int, double>>> adj;
    std::unordered_map<int, Tree> cache;
    std::queue<int> fifo;
    size_t capacity = 0;

public:
    vector<Point> nodes;

    double length(int a, int b) const {
        auto p = nodes[a], q = nodes[b];
        return std::hypot(p.x - q.x, p.y - q.y);
    }

    bool load(const Json& campus) {
        if (!campus.contains("nodes") || !campus["nodes"].is_array() ||
            !campus.contains("edges") || !campus["edges"].is_array()) return false;
        for (auto& point : campus["nodes"]) {
            if (!point.is_array() || point.size() < 2 ||
                !point[0].is_number() || !point[1].is_number()) return false;
            nodes.push_back({point[0], point[1]});
        }
        if (nodes.size() < 2) return false;
        adj.resize(nodes.size());
        for (auto& edge : campus["edges"]) {
            if (!edge.is_array() || edge.size() < 2) return false;
            for (int i : {0, 1}) {
                if (!edge[i].is_number_integer() || edge[i] < 0 || edge[i] >= nodes.size())
                    return false;
            }
            int a = edge[0], b = edge[1];
            double d = length(a, b);
            if (d > Eps) {
                adj[a].emplace_back(b, d);
                adj[b].emplace_back(a, d);
            }
        }
        // 用 FIFO 控制缓存内存，树的距离和前驱数组合计目标不超过 24 MiB。
        capacity = std::max<size_t>(1, (24u << 20) / (nodes.size() * (sizeof(double) + sizeof(int))));
        return true;
    }

    const Tree& tree(int root) {
        if (auto hit = cache.find(root); hit != cache.end()) return hit->second;
        if (fifo.size() == capacity) {
            cache.erase(fifo.front());
            fifo.pop();
        }
        fifo.push(root);
        Tree& result = cache[root];
        result.dist.assign(nodes.size(), Inf);
        result.parent.assign(nodes.size(), -1);
        result.dist[root] = 0;
        using Item = std::pair<double, int>;
        std::priority_queue<Item, vector<Item>, std::greater<Item>> heap;
        heap.emplace(0, root);
        while (!heap.empty()) {
            auto [du, u] = heap.top();
            heap.pop();
            if (du > result.dist[u]) continue; // 跳过已经松弛过的旧条目。
            ++result.settled;
            for (auto [v, w] : adj[u]) {
                if (du + w < result.dist[v]) {
                    result.dist[v] = du + w;
                    result.parent[v] = u;
                    heap.emplace(du + w, v);
                }
            }
        }
        return result;
    }

    // 所有站点已在载入时验证连通。倒查前驱、出栈后正好按行驶顺序排列。
    void append(int from, int to, std::deque<int>& way) {
        const auto& parent = tree(from).parent;
        std::stack<int> reverse;
        for (int v = to; v != from; v = parent[v]) reverse.push(v);
        while (!reverse.empty()) {
            way.push_back(reverse.top());
            reverse.pop();
        }
    }
};

// Fenwick 树。外部使用零基 POI 编号，内部下标从 1 开始。
class Weights {
    vector<int> tree, values;
public:
    int total = 0;
    void resize(int n) {
        tree.assign(n + 1, 0);
        values.assign(n, 0);
        total = 0;
    }
    void set(int id, int weight) {
        int diff = weight - values[id];
        values[id] = weight;
        total += diff;
        for (int i = id + 1; i < int(tree.size()); i += i & -i) tree[i] += diff;
    }
    // 找到区间覆盖随机数 rank 的第一个站点，0 <= rank < total。
    int select(int rank) const {
        int bit = 1, id = 0;
        while (bit <= int(values.size()) / 2) bit *= 2;
        for (; bit > 0; bit /= 2) {
            int next = id + bit;
            if (next < int(tree.size()) && tree[next] <= rank) {
                rank -= tree[next];
                id = next;
            }
        }
        return id;
    }
};

struct Site {
    string name, kind;
    int node, pending = 0;
    bool pickup() const { return kind == "商家" || kind == "校门"; }
};

// 只折叠 ASCII 大小写和空白，避免依赖系统语言环境。
string normalize(const string& input) {
    string out;
    for (unsigned char c : input) {
        if (c > 32) out += char(c >= 'A' && c <= 'Z' ? c + 32 : c);
    }
    return out;
}

// 为短地名建立有序后缀索引。二分定位后只扫描匹配的后缀范围。
class SearchIndex {
    std::multimap<string, int> suffix;
public:
    void add(const string& text, int id) {
        auto key = normalize(text);
        for (size_t i = 0; i < key.size(); ++i) {
            if ((static_cast<unsigned char>(key[i]) & 0xc0) != 0x80)
                suffix.emplace(key.substr(i), id);
        }
    }
    vector<int> find(const string& input, const vector<Site>& sites) const {
        string q = normalize(input);
        vector<int> ids;
        if (q.empty()) {
            for (int i = 0; i < int(sites.size()); ++i) ids.push_back(i);
            return ids;
        }
        std::unordered_map<int, bool> seen;
        std::array<vector<int>, 4> ranked;
        for (auto it = suffix.lower_bound(q); it != suffix.end(); ++it) {
            if (it->first.compare(0, q.size(), q) != 0) break;
            int id = it->second;
            if (!seen.emplace(id, true).second) continue;
            const auto name = normalize(sites[id].name);
            auto pos = name.find(q);
            int rank = name == q ? 0 : pos == 0 ? 1 : pos != string::npos ? 2 : 3;
            ranked[rank].push_back(id);
        }
        for (auto& group : ranked) ids.insert(ids.end(), group.begin(), group.end());
        return ids;
    }
};

enum class Status { Waiting, Pickup, Drop, Done };
const char* statusName[] = {"waiting", "pickup", "drop", "done"};

struct Order {
    int id, from, to;
    int cents;
    double created, deadline, expires, distance;
    Status status = Status::Waiting;
    double extra = 0, finished = 0;
};

struct Stop {
    int poi, id;
    bool pickup;
    double meters; // 从骑手当前位置到该站沿规划路线的累计距离
};

struct Rider {
    // 在道路中段时，当前位置是从 at 到 path.front() 走了 offset 米的点。
    int at = 0;
    double offset = 0;
    std::deque<int> path;
    std::deque<Stop> stops;
    vector<int> jobs;
    int count = 0, cents = 0;
    double remaining() const { return stops.empty() ? 0 : stops.back().meters; }
};

struct Plan {
    vector<Stop> stops;
    bool reverse = false;
    int plans = 0, visited = 0;
    double length() const { return stops.empty() ? 0 : stops.back().meters; }
};

struct Event {
    enum Type { Expire, Spawn, Dispatch };
    double time;
    Type type;
    int id;
    bool operator>(const Event& other) const {
        return std::tie(time, type, id) > std::tie(other.time, other.type, other.id);
    }
};

template<class Stops>
double arrival(const Stops& stops, int order) {
    for (const auto& stop : stops)
        if (!stop.pickup && stop.id == order) return stop.meters / Speed;
    return 0;
}
} // namespace

struct Engine::World {
    Roads roads;
    vector<Site> sites;
    SearchIndex index;
    Weights pickups, drops;
    std::minstd_rand rng;
    std::array<Rider, 5> riders{};
    std::unordered_map<int, Order> live;
    std::deque<int> board;
    std::deque<Order> history;
    std::priority_queue<Event, vector<Event>, std::greater<Event>> events;
    double now = 11 * 3600 + 30 * 60;
    int period = -1, generated = 0, expired = 0;
    bool online = true;

    // 给定种子时，原生版与浏览器版使用相同的伪随机数序列。
    int draw(int n) {
        return int(uint64_t(rng() - rng.min()) * n / (rng.max() - rng.min() + 1u));
    }

    Point position(const Rider& rider) const {
        Point p = roads.nodes[rider.at];
        if (rider.offset <= 0) return p;
        Point q = roads.nodes[rider.path.front()];
        double f = rider.offset / roads.length(rider.at, rider.path.front());
        return {p.x + (q.x - p.x) * f, p.y + (q.y - p.y) * f};
    }

    int currentPeriod() const {
        int hour = int(std::fmod(now / 3600, 24.0));
        if (hour >= 11 && hour < 14) return 1;
        if (hour >= 17 && hour < 20) return 2;
        return 0;
    }

    void updateWeight(int id) {
        const Site& site = sites[id];
        // 每多一张待抢单，降低同一站点连续被抽到的概率。
        int scale = 1 + site.pending;
        if (site.pickup()) {
            int base = site.kind == "商家" ? 120 : 65;
            pickups.set(id, base / scale);
        } else {
            int base = 50;
            if (site.kind == "宿舍") base = period == 2 ? 220 : period == 1 ? 155 : 85;
            if (site.kind == "教学") base = period == 2 ? 40 : period == 1 ? 85 : 130;
            if (site.kind == "办公") base = period == 2 ? 25 : 65;
            drops.set(id, base / scale);
        }
    }

    void refreshWeights() {
        if (period == currentPeriod()) return;
        period = currentPeriod();
        for (int i = 0; i < int(sites.size()); ++i) updateWeight(i);
    }

    void pending(const Order& order, int delta) {
        for (int id : {order.from, order.to}) {
            sites[id].pending += delta;
            updateWeight(id);
        }
    }

    double distance(int from, int to) {
        return roads.tree(sites[from].node).dist[sites[to].node];
    }

    // 自动发单尽量避开过近的站点。小样本也保证有限步退出。
    int generate(int from = -1, int to = -1) {
        refreshWeights();
        if (from < 0) {
            for (int attempt = 0; attempt < 12; ++attempt) {
                from = pickups.select(draw(pickups.total));
                to = drops.select(draw(drops.total));
                if (distance(from, to) >= 70) break;
            }
            if (sites[from].node == sites[to].node) {
                for (int i = 0; i < int(sites.size()); ++i) {
                    if (sites[i].node == sites[to].node) continue;
                    if (sites[i].pickup()) from = i;
                    else to = i;
                    break;
                }
            }
        }
        double meters = distance(from, to);
        int fee = 230 + 10 * int(std::round(meters / 65)) + (period ? 60 : 0) + 10 * draw(9);
        double deadline = now + (std::ceil(meters / Speed / 60) + 6 + draw(4)) * 60;
        double expires = now + 165 + draw(106);
        Order order{++generated, from, to, fee, now, deadline, expires, meters};
        live.emplace(order.id, order);
        board.push_back(order.id);
        pending(order, 1);
        events.push({expires, Event::Expire, order.id});
        return order.id;
    }

    // 按最多三单构造局部距离矩阵，再枚举合法取送序列。递归深度至多 6。
    Plan optimize(const Rider& rider, int extraId) {
        std::array<const Order*, Capacity> orders{};
        int n = 0;
        for (int id : rider.jobs) orders[n++] = &live.at(id);
        orders[n++] = &live.at(extraId);
        constexpr int M = 2 * Capacity;
        int poi[M]{}, node[M]{};
        double leg[M][M]{}, first[M]{};
        bool reverse[M]{};
        int picked = 0;
        for (int i = 0; i < n; ++i) {
            poi[i * 2] = orders[i]->from;
            poi[i * 2 + 1] = orders[i]->to;
            if (orders[i]->status == Status::Drop) picked |= 1 << i;
        }
        for (int i = 0; i < n * 2; ++i) node[i] = sites[poi[i]].node;
        Plan best;
        for (int i = 0; i < n * 2; ++i) {
            const auto& tree = roads.tree(node[i]);
            if (std::find(node, node + i, node[i]) == node + i) best.visited += tree.settled;
            for (int j = 0; j < n * 2; ++j) leg[i][j] = tree.dist[node[j]];
            // 骑手已进入一条边时，分别考察继续前进及沿原边折返。
            first[i] = tree.dist[rider.at] + rider.offset;
            if (rider.offset > 0) {
                int next = rider.path.front();
                double forward = roads.length(rider.at, next) - rider.offset + tree.dist[next];
                reverse[i] = first[i] < forward;
                first[i] = std::min(first[i], forward);
            }
        }

        double bestCost = Inf;
        int sequence[M]{};
        Stop path[M]{};
        auto dfs = [&](auto&& self, int taken, int done, int depth,
                       double walked, double late, double sumArrival) -> void {
            if (done == (1 << n) - 1) {
                ++best.plans;
                // 罚时均换算成等效米数。里程相近时让订单更早送达。
                double cost = walked + Speed * (late * 3 + sumArrival * 0.03);
                if (cost + Eps < bestCost) {
                    bestCost = cost;
                    best.stops.assign(path, path + depth);
                    best.reverse = reverse[sequence[0]];
                }
                return;
            }
            for (int i = 0; i < n; ++i) {
                int bit = 1 << i;
                if (done & bit) continue;
                bool pickup = !(taken & bit);
                int k = i * 2 + (pickup ? 0 : 1);
                double meters = walked + (depth ? leg[sequence[depth - 1]][k] : first[k]);
                sequence[depth] = k;
                path[depth] = {poi[k], orders[i]->id, pickup, meters};
                double eta = pickup ? 0 : meters / Speed;
                double penalty = pickup ? 0 : std::max(0.0, now + eta - orders[i]->deadline);
                self(self, taken | bit, pickup ? done : done | bit, depth + 1,
                     meters, late + penalty, sumArrival + eta);
            }
        };
        dfs(dfs, picked, 0, 0, 0, 0, 0);
        return best;
    }

    void apply(Rider& rider, const Plan& plan) {
        int anchor = rider.at;
        if (rider.offset > 0) {
            int next = rider.path.front();
            if (plan.reverse) {
                rider.offset = roads.length(rider.at, next) - rider.offset;
                std::swap(rider.at, next);
            }
            anchor = next;
        }
        rider.path.clear();
        if (anchor != rider.at) rider.path.push_back(anchor);
        rider.stops.assign(plan.stops.begin(), plan.stops.end());
        for (const auto& stop : rider.stops) {
            int target = sites[stop.poi].node;
            roads.append(anchor, target, rider.path);
            anchor = target;
        }
    }

    // 一帧可跨多条边和多个停靠点，送达时间按真实跨越时刻结算。
    void advance(Rider& rider, double dt) {
        double budget = dt * Speed;
        while (!rider.path.empty()) {
            int next = rider.path.front();
            double remain = roads.length(rider.at, next) - rider.offset;
            if (budget + Eps < remain) {
                rider.offset += budget;
                break;
            }
            rider.at = next;
            rider.offset = 0;
            rider.path.pop_front();
            budget = std::max(0.0, budget - remain);
        }
        while (!rider.stops.empty() && rider.stops.front().meters <= dt * Speed + Eps) {
            Stop stop = rider.stops.front();
            rider.stops.pop_front();
            auto& order = live.at(stop.id);
            if (stop.pickup) {
                order.status = Status::Drop;
                continue;
            }
            order.status = Status::Done;
            order.finished = now + stop.meters / Speed;
            ++rider.count;
            rider.cents += order.cents;
            if (&rider == &riders[0]) {
                history.push_front(order);
                if (history.size() > 50) history.pop_back();
            }
            rider.jobs.erase(std::find(rider.jobs.begin(), rider.jobs.end(), stop.id));
            live.erase(stop.id);
        }
        for (auto& stop : rider.stops) stop.meters -= dt * Speed;
    }

    void removeFromBoard(int id) {
        pending(live.at(id), -1);
        board.erase(std::find(board.begin(), board.end(), id));
    }

    void accept(Rider& rider, int id) {
        Plan plan = optimize(rider, id);
        removeFromBoard(id);
        auto& order = live.at(id);
        order.status = Status::Pickup;
        order.extra = plan.length() - rider.remaining();
        rider.jobs.push_back(id);
        apply(rider, plan);
        advance(rider, 0); // 就在取餐点时立即取餐
    }

    // 模拟骑手与玩家竞争同一订单池。新单留出看单窗口，再由空闲骑手择优抢单。
    void dispatch() {
        double bestCost = Inf;
        int who = -1, which = -1;
        for (int i = 1; i < int(riders.size()); ++i) {
            if (!riders[i].jobs.empty()) continue;
            for (int id : board) {
                const auto& order = live.at(id);
                if (now - order.created < 50) continue;
                double pickup = roads.tree(sites[order.from].node).dist[riders[i].at];
                double cost = pickup + order.distance * 0.35 - order.cents
                    - 2 * (now - order.created);
                if (cost < bestCost) {
                    bestCost = cost;
                    who = i;
                    which = id;
                }
            }
        }
        if (who > 0) accept(riders[who], which);
    }

    void refill() {
        while (board.size() < 5) generate();
    }

    void scheduleSpawn() {
        double wait = currentPeriod() ? 13 + draw(17) : 32 + draw(26);
        events.push({now + wait, Event::Spawn, 0});
    }

    void tick(double dt) {
        const double until = now + dt;
        auto moveTo = [&](double time) {
            for (auto& rider : riders) advance(rider, time - now);
            now = time;
        };
        while (!events.empty() && events.top().time <= until) {
            Event event = events.top();
            events.pop();
            moveTo(event.time);
            if (event.type == Event::Expire) {
                // 已经接走的订单仍有原来的到期事件，按状态惰性丢弃。
                auto it = live.find(event.id);
                if (it != live.end() && it->second.status == Status::Waiting) {
                    removeFromBoard(event.id);
                    live.erase(it);
                    ++expired;
                }
            } else if (event.type == Event::Spawn) {
                if (board.size() < 12) generate();
                scheduleSpawn();
            } else {
                dispatch();
                events.push({now + 14 + draw(14), Event::Dispatch, 0});
            }
            refill();
        }
        moveTo(until);
    }

    string init(const Json& req) {
        if (!req.contains("campus") || !roads.load(req["campus"])) return "路网数据无效";
        const auto& campus = req["campus"];
        if (!campus.contains("pois") || !campus["pois"].is_array()) return "缺少站点数据";
        for (auto& item : campus["pois"]) {
            if (!indexed(item, "node", roads.nodes.size()) || !item.contains("name")
                || !item["name"].is_string() || !item.contains("kind") || !item["kind"].is_string())
                return "站点数据无效";
            int id = int(sites.size());
            sites.push_back({item["name"], item["kind"], item["node"]});
            index.add(sites.back().name, id);
            index.add(sites.back().kind, id);
        }
        pickups.resize(int(sites.size()));
        drops.resize(int(sites.size()));
        refreshWeights();
        if (pickups.total == 0 || drops.total == 0) return "需要取餐点和送达点";
        const auto& first = roads.tree(sites[0].node);
        bool distinct = false;
        for (const auto& site : sites) {
            if (!std::isfinite(first.dist[site.node])) return "站点之间没有连通的道路";
            if (site.node != sites[0].node) distinct = true;
        }
        if (!distinct) return "站点位置全部重合";
        if (req.contains("seed") && req["seed"].is_number_integer())
            rng.seed(req["seed"].get<uint32_t>());
        if (req.contains("start") && !indexed(req, "start", sites.size())) return "起点无效";
        int start = req.contains("start") ? req["start"].get<int>() : pickups.select(pickups.total / 2);
        riders[0].at = sites[start].node;
        for (size_t i = 1; i < riders.size(); ++i) {
            riders[i].at = sites[drops.select(draw(drops.total))].node;
            accept(riders[i], generate());
        }
        for (int i = 0; i < 8; ++i) generate();
        scheduleSpawn();
        events.push({now + 18, Event::Dispatch, 0});
        return {};
    }

    Json orderJson(const Order& order, double extra, double eta) const {
        Json result = {{"id", order.id}, {"from", order.from}, {"to", order.to},
                       {"fee", order.cents / 100.0}, {"created", order.created},
                       {"deadline", order.deadline}, {"expires", order.expires},
                       {"status", statusName[int(order.status)]}, {"distance", order.distance},
                       {"extra", extra}, {"eta", eta}};
        if (order.status == Status::Done) result["finished"] = order.finished;
        return result;
    }

    Json routeJson(const Rider& rider) const {
        Json route = Json::array(), stops = Json::array();
        route.push_back(xy(position(rider)));
        for (int node : rider.path) route.push_back(xy(roads.nodes[node]));
        for (const auto& stop : rider.stops) {
            stops.push_back({{"poi", stop.poi}, {"id", stop.id},
                             {"type", stop.pickup ? "pickup" : "drop"},
                             {"eta", stop.meters / Speed}});
        }
        return {{"route", std::move(route)}, {"stops", std::move(stops)},
                {"distance", rider.remaining()}, {"eta", rider.remaining() / Speed}};
    }

    Json route(int from, int to) {
        Rider rider;
        rider.at = sites[from].node;
        const auto& tree = roads.tree(rider.at);
        rider.stops.push_back({from, 0, true, 0});
        rider.stops.push_back({to, 0, false, tree.dist[sites[to].node]});
        roads.append(rider.at, sites[to].node, rider.path);
        auto result = routeJson(rider);
        result["visited"] = tree.settled;
        result["plans"] = 1;
        return result;
    }

    Json preview(int id) {
        Rider rider = riders[0];
        Plan plan = optimize(rider, id);
        apply(rider, plan);
        Json result = routeJson(rider);
        result["visited"] = plan.visited;
        result["plans"] = plan.plans;
        return result;
    }

    Json offers() {
        const Rider& me = riders[0];
        struct Choice { double score; int id; double extra, eta; };
        vector<Choice> ranked;
        for (int id : board) {
            const auto& order = live.at(id);
            double extra, eta;
            if (me.jobs.size() == Capacity) {
                // 满载时只展示接在现有路线末尾的估计，禁止直接接第四单。
                extra = distance(me.stops.back().poi, order.from) + order.distance;
                eta = (me.remaining() + extra) / Speed;
            } else {
                auto plan = optimize(me, id);
                extra = plan.length() - me.remaining();
                eta = arrival(plan.stops, id);
            }
            double late = std::max(0.0, now + eta - order.deadline);
            double score = extra + 0.8 * eta + 12 * late - 1.6 * order.cents;
            ranked.push_back({score, id, extra, eta});
        }
        std::sort(ranked.begin(), ranked.end(), [](const Choice& a, const Choice& b) {
            return std::tie(a.score, a.id) < std::tie(b.score, b.id);
        });
        Json result = Json::array();
        for (const auto& choice : ranked)
            result.push_back(orderJson(live.at(choice.id), choice.extra, choice.eta));
        return result;
    }

    Json state() {
        Json people = Json::array(), done = Json::array();
        for (const auto& rider : riders) {
            Json item = routeJson(rider);
            auto p = position(rider);
            item["x"] = p.x;
            item["y"] = p.y;
            item["income"] = rider.cents / 100.0;
            item["count"] = rider.count;
            item["orders"] = Json::array();
            for (int id : rider.jobs) {
                const auto& order = live.at(id);
                item["orders"].push_back(orderJson(order, order.extra, arrival(rider.stops, id)));
            }
            people.push_back(std::move(item));
        }
        for (const auto& order : history) done.push_back(orderJson(order, order.extra, 0));
        return {{"now", now}, {"online", online}, {"riders", std::move(people)},
                {"offers", offers()}, {"history", std::move(done)}, {"generated", generated},
                {"expired", expired}};
    }

    Json run(const string& op, const Json& req, bool silent) {
        int added = 0;
        if (op == "tick") {
            if (!req.contains("dt") || !req["dt"].is_number() || req["dt"] < 0 || req["dt"] > 3600)
                return error("模拟步长须在 0 到 3600 秒之间");
            tick(req["dt"]);
        } else if (op == "route" || op == "generate") {
            if (op == "generate" && board.size() >= BoardLimit) return error("待抢订单已满");
            if (op == "route" || req.contains("from") || req.contains("to")) {
                if (!indexed(req, "from", sites.size()) || !indexed(req, "to", sites.size()))
                    return error("请选择有效的起点和终点");
                int from = req["from"], to = req["to"];
                if (op == "route") return route(from, to);
                if (sites[from].node == sites[to].node) return error("取送点位于同一处，请换个站点");
                added = generate(from, to);
            } else {
                added = generate();
            }
        } else if (op == "online") {
            if (!req.contains("value") || !req["value"].is_boolean()) return error("接单状态无效");
            online = req["value"];
        } else if (op == "search") {
            if (!req.contains("q") || !req["q"].is_string()) return error("请输入站点名称");
            return {{"ids", index.find(req["q"], sites)}};
        } else if (op == "accept" || op == "skip" || op == "preview") {
            if (!indexed(req, "id", size_t(generated) + 1)) return error("订单编号无效");
            int id = req["id"];
            if (!live.count(id) || live.at(id).status != Status::Waiting)
                return error("订单已被抢走或已过期");
            if (op == "skip") {
                removeFromBoard(id);
                live.erase(id);
                refill();
            } else {
                if (riders[0].jobs.size() >= Capacity) return error("同时最多配送 3 单");
                if (op == "preview") return preview(id);
                if (!online) return error("请先开启接单");
                accept(riders[0], id);
                refill();
            }
        } else if (op != "state") return error("未知操作");
        Json result = silent ? Json::object() : state();
        if (added) result["id"] = added;
        return result;
    }
};

Engine::Engine() = default;
Engine::~Engine() = default;

nlohmann::json Engine::run(const nlohmann::json& request) {
    if (!request.contains("op") || !request["op"].is_string()) return error("缺少操作名称");
    string op = request["op"];
    bool silent = request.contains("silent") && request["silent"] == true;
    if (op == "init") {
        auto next = std::make_unique<World>();
        string issue = next->init(request);
        if (!issue.empty()) return error(issue);
        world = std::move(next);
        return silent ? Json::object() : world->state();
    }
    if (!world) return error("请先载入校园数据");
    return world->run(op, request, silent);
}
