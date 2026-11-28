/* ============================================================
   graph.js — 轨道拓扑：节点 / 区段 / 寻路 / 进路联锁
   ============================================================ */
(function (global) {
  'use strict';
  var TD = global.TD, U = TD.U;

  /**
   * 节点 kind:
   *   'sig'      信号机（列车在此等待进路）
   *   'sw'       道岔
   *   'plat'     站台停车点
   *   'joint'    普通连接点
   *   'buf'      尽头线 / 出站点
   *   'thru'     直通(通过)停车点
   */
  function Graph() {
    this.nodes = Object.create(null);
    this.edges = Object.create(null);
    this.adj = Object.create(null);   // nodeId -> [edgeId]
    this.switches = [];               // 道岔节点 id 列表
    this.edgeCount = 0;
  }

  Graph.prototype.addNode = function (id, x, y, kind, extra) {
    var n = { id: id, x: x, y: y, kind: kind || 'joint', edges: [] };
    if (extra) for (var k in extra) n[k] = extra[k];
    this.nodes[id] = n;
    this.adj[id] = n.edges;
    if (kind === 'sw') this.switches.push(id);
    return n;
  };

  Graph.prototype.hasNode = function (id) { return !!this.nodes[id]; };

  /**
   * 添加区段。via 为中间点（直线连接 a→b 时可省略）
   */
  Graph.prototype.addEdge = function (id, aId, bId, via) {
    var a = this.nodes[aId], b = this.nodes[bId];
    if (!a || !b) throw new Error('addEdge: 缺少节点 ' + aId + ' / ' + bId);
    var pts = [{ x: a.x, y: a.y }];
    if (via) for (var i = 0; i < via.length; i++) pts.push({ x: via[i][0], y: via[i][1] });
    pts.push({ x: b.x, y: b.y });
    var e = {
      id: id, a: aId, b: bId, poly: U.makePoly(pts),
      len: 0, index: this.edgeCount++
    };
    e.len = e.poly.len;
    this.edges[id] = e;
    a.edges.push(id);
    b.edges.push(id);
    return e;
  };

  /** 另一端的节点 id */
  Graph.prototype.other = function (edgeId, nodeId) {
    var e = this.edges[edgeId];
    return e.a === nodeId ? e.b : e.a;
  };

  /**
   * 该区段从 nodeId 出发时的折线（必要时反向）
   * 返回的 poly 已缓存，带 rev 标记
   */
  Graph.prototype.oriented = function (edgeId, fromNodeId) {
    var e = this.edges[edgeId];
    if (e.a === fromNodeId) return e.poly;
    if (!e._revPoly) {
      var pts = e.poly.pts.slice().reverse();
      e._revPoly = U.makePoly(pts);
    }
    return e._revPoly;
  };

  /**
   * Dijkstra 最短进路：节点 → 节点
   * @param {string} fromId
   * @param {string} toId
   * @param {object} [opt] {cost:fn(edge)=>number, avoid:Object<edgeId,true>}
   * @returns {Array<{e:string, rev:boolean}>|null} 区段序列
   */
  Graph.prototype.path = function (fromId, toId, opt) {
    if (fromId === toId) return [];
    opt = opt || {};
    var costFn = opt.cost || null;
    var avoid = opt.avoid || null;

    var dist = Object.create(null), prev = Object.create(null);
    var visited = Object.create(null);
    dist[fromId] = 0;
    // 简易优先队列（图很小，线性扫描足够）
    var open = [fromId];
    var guard = 0;

    while (open.length && guard++ < 20000) {
      // 取最小
      var bi = 0, bd = Infinity;
      for (var i = 0; i < open.length; i++) {
        var d = dist[open[i]];
        if (d < bd) { bd = d; bi = i; }
      }
      var cur = open.splice(bi, 1)[0];
      if (cur === toId) break;
      if (visited[cur]) continue;
      visited[cur] = true;

      var es = this.adj[cur] || [];
      for (var j = 0; j < es.length; j++) {
        var eid = es[j];
        if (avoid && avoid[eid]) continue;
        var e = this.edges[eid];
        var nb = (e.a === cur) ? e.b : e.a;
        if (visited[nb]) continue;
        var w = costFn ? costFn(e, cur) : e.len;
        var nd = bd + w;
        if (dist[nb] === undefined || nd < dist[nb]) {
          dist[nb] = nd;
          prev[nb] = { node: cur, edge: eid };
          open.push(nb);
        }
      }
    }

    if (dist[toId] === undefined) return null;

    // 回溯
    var seq = [];
    var cn = toId;
    var hops = 0;
    while (cn !== fromId && hops++ < 5000) {
      var p = prev[cn];
      if (!p) return null;
      seq.push({ e: p.edge, rev: (this.edges[p.edge].a !== p.node) });
      cn = p.node;
    }
    seq.reverse();
    return seq;
  };

  /** 进路总长度 */
  Graph.prototype.seqLen = function (seq) {
    var s = 0;
    for (var i = 0; i < seq.length; i++) s += this.edges[seq[i].e].len;
    return s;
  };

  /** 进路点数组拼接（用于生成列车走廊） */
  Graph.prototype.seqPoints = function (seq, startNodeId) {
    var pts = [];
    var cur = startNodeId;
    for (var i = 0; i < seq.length; i++) {
      var p = this.oriented(seq[i].e, cur).pts;
      for (var j = 0; j < p.length; j++) {
        if (pts.length && j === 0) continue; // 跳过重复端点
        pts.push({ x: p[j].x, y: p[j].y });
      }
      cur = this.other(seq[i].e, cur);
    }
    return pts;
  };

  /** 进路涉及的节点集合（含中间道岔） */
  Graph.prototype.seqNodes = function (seq, startNodeId) {
    var out = [startNodeId];
    var cur = startNodeId;
    for (var i = 0; i < seq.length; i++) {
      cur = this.other(seq[i].e, cur);
      out.push(cur);
    }
    return out;
  };

  TD.Graph = Graph;
  TD.makeGraph = function () { return new Graph(); };

})(window);
