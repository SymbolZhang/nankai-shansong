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
constexpr double Speed = 20.0; // 校园模拟统一 5 倍速。4 米/模拟秒，20 米/真实秒。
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
    double remaining() const { return stops.empty() ? 0 : stops.back().meters; }
};

struct Plan {
    vector<Stop> stops;
    bool reverse = false;
    int plans = 0, visited = 0;
    double length() const { return stops.empty() ? 0 : stops.back().meters; }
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
    // 模块只缓存道路和索引。每次请求从数据库快照重建一名骑手，绝不在实例之间共享用户状态。
    std::unordered_map<int, Order> live;
    std::deque<int> board;
    double now = 0;
    int period = -1;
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
        int hour = int(std::fmod(now / 3600 + 8, 24.0));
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
    Json generate(int from = -1, int to = -1) {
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
        double deadline = now + (std::ceil(meters / Speed / 60) + 2 + draw(2)) * 60;
        Order order{0, from, to, fee, now, deadline, now + 90, meters};
        pending(order, 1);
        return {{"src",from},{"dst",to},{"cents",fee},{"distance",meters},
                {"ttl",90 + draw(36)},{"due",int(std::round(deadline-now))}};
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
            rider.jobs.erase(std::remove(rider.jobs.begin(), rider.jobs.end(), stop.id),rider.jobs.end());
            live.erase(stop.id);
        }
        for(auto& stop:rider.stops) stop.meters -= dt*Speed;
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
        return {};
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

    Json offers(const Rider& me) {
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
            double score = extra + 4.0 * eta + 60 * late - 1.6 * order.cents;
            ranked.push_back({score, id, extra, eta});
        }
        std::sort(ranked.begin(), ranked.end(), [](const Choice& a, const Choice& b) {
            return std::tie(a.score, a.id) < std::tie(b.score, b.id);
        });
        Json result = Json::array();
        for (const auto& choice : ranked)
            result.push_back({{"id",choice.id},{"extra",choice.extra},{"eta",choice.eta}});
        return result;
    }

    // 所有入参来自服务端可信订单或预览快照。账目、归属与费用不由客户端决定。
    bool put(const Json& item, Status status) {
        if (!indexed(item, "src", sites.size()) || !indexed(item, "dst", sites.size())
            || !indexed(item, "id", 2147483647) || !item.contains("deadline") || !item["deadline"].is_number()
            || !indexed(item,"cents",1000000)) return false;
        int id=item["id"], from=item["src"], to=item["dst"], cents=item["cents"];
        const double deadline=item["deadline"].get<double>() / 1000.;
        return live.emplace(id,Order{id,from,to,cents,now,deadline,0,distance(from,to),status}).second;
    }

    Json pack(const Rider& rider) {
        Json jobs=Json::array(), stops=Json::array();
        for(int id:rider.jobs) {
            const Order& o=live.at(id);
            jobs.push_back({{"id",id},{"src",o.from},{"dst",o.to},{"cents",o.cents},
                            {"deadline",std::round(o.deadline*1000)},{"picked",o.status==Status::Drop}});
        }
        for(auto& stop:rider.stops)
            stops.push_back({{"poi",stop.poi},{"id",stop.id},{"pickup",stop.pickup},{"meters",stop.meters}});
        return {{"at",rider.at},{"offset",rider.offset},{"path",rider.path},{"stops",stops},
                {"jobs",jobs},{"t",std::round(now*1000)}};
    }

    bool restore(Rider& r,const Json& snapshot) {
        if(!indexed(snapshot,"at",roads.nodes.size()))return false;
        r.at=snapshot["at"];
        if(!snapshot.contains("jobs"))return true;
        if(snapshot["jobs"].size()>Capacity)return false;
        r.offset=snapshot.at("offset");
        for(auto& j:snapshot["jobs"]){
            if(!put(j,j.at("picked").get<bool>()?Status::Drop:Status::Pickup))return false;
            r.jobs.push_back(j.at("id"));
        }
        for(int v:snapshot.at("path")){
            if(v<0||v>=int(roads.nodes.size()))return false;
            r.path.push_back(v);
        }
        if(r.offset<0||(r.path.empty()&&r.offset>0))return false;
        for(auto& s:snapshot.at("stops")){
            if(!indexed(s,"poi",sites.size())||!live.count(s.at("id")))return false;
            r.stops.push_back({s.at("poi"),s.at("id"),s.at("pickup"),s.at("meters")});
        }
        const double elapsed=std::max(0.0,now-snapshot.at("t").get<double>()/1000.);
        advance(r,elapsed);
        return true;
    }

    Json handle(const string& op,const Json& req) {
        live.clear(); board.clear();
        if(op=="route"){
            if(!indexed(req,"from",sites.size())||!indexed(req,"to",sites.size()))return error("无效站点");
            return route(req["from"],req["to"]);
        }
        if(op=="search")return {{"ids",index.find(req.value("q",string()),sites)}};
        now=req.value("now",0.)/1000.;
        if(op=="spawn"){
            rng.seed(req.value("seed",1u)); period=-1;
            for(auto& site:sites)site.pending=0;
            refreshWeights();
            if(req.contains("pending"))for(auto& o:req["pending"]){
                if(!indexed(o,"src",sites.size())||!indexed(o,"dst",sites.size()))return error("订单无效");
                for(int id:{o.at("src").get<int>(),o.at("dst").get<int>()}){
                    sites[id].pending++;updateWeight(id);
                }
            }
            Json out=Json::array();
            if(req.contains("from")||req.contains("to")){
                if(!indexed(req,"from",sites.size())||!indexed(req,"to",sites.size()))return error("请选择有效站点");
                int a=req["from"], b=req["to"];
                if(!sites[a].pickup()||sites[b].pickup()||sites[a].node==sites[b].node)return error("取送站点不合适");
                out.push_back(generate(a,b));
            }else{
                int n=std::clamp(req.value("count",1),1,20);
                while(n--)out.push_back(generate());
            }
            return {{"orders",out}};
        }
        if(!req.contains("rider"))return error("缺少骑手");
        Rider r;
        if(!restore(r,req["rider"]))return error("骑手状态无效");
        if(op=="where")return routeJson(r);
        if(req.contains("offers"))for(auto& o:req["offers"]){
            if(!put(o,Status::Waiting))return error("订单已变更");
            board.push_back(o.at("id"));
        }
        if(op=="rank")return {{"offers",offers(r)}};
        if(op!="plan"||!indexed(req,"id",2147483647))return error("操作无效");
        int id=req["id"];
        if(!live.count(id)||live.at(id).status!=Status::Waiting)return error("订单已被抢走");
        if(r.jobs.size()>=Capacity)return error("同时最多配送 3 单");
        const auto plan=optimize(r,id);
        const double extra=plan.length()-r.remaining();
        apply(r,plan);
        r.jobs.push_back(id); live.at(id).status=Status::Pickup;
        Json result=routeJson(r);
        result["plans"]=plan.plans;
        result["extra"]=extra;
        result["motion"]=pack(r);
        return result;
    }
};

Engine::Engine()=default;
Engine::~Engine()=default;
nlohmann::json Engine::run(const nlohmann::json& req) {
    const auto op=req.value("op",string());
    if(op=="init"){
        auto next=std::make_unique<World>();
        const auto issue=next->init(req);
        if(!issue.empty())return error(issue);
        world=std::move(next);
        return {{"ready",true}};
    }
    if(!world)return error("尚未载入地图");
    return world->handle(op,req);
}
