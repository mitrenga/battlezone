/**
 * stlViewer — a small STL viewer for the /about page: every
 * `<figure class="stl" data-src="stl/tank.stl">` gets an SVG with the model
 * (flat shaded, painter's algorithm, orthographic), turned by dragging
 * (mouse or touch), and a download link of the file. No animation of its
 * own: the model is rendered once and then after every drag, the SVG
 * polygons reused (only their attributes change).
 *
 * Classic script without dependencies (no import header; standalone in
 * config/compile.json, so the build copies it to js/); binary and ASCII STL.
 * Not part of the game (the about page is static HTML outside the app), so
 * no svision here.
 */
(function() {
  'use strict';

  var SIZE = 320;                       // the SVG's viewBox, square
  var LIGHT = normalize([-0.4, -0.6, 0.7]);
  var PITCH = 0.35;                     // the initial tilt (the camera a little above)
  var SVG_NS = 'http://www.w3.org/2000/svg';

  function normalize(v) {
    var l = Math.hypot(v[0], v[1], v[2]) || 1;
    return [v[0]/l, v[1]/l, v[2]/l];
  }

  /** @returns {Float32Array} 9 numbers per triangle (three vertices), or null */
  function parseStl(buffer) {
    var view = new DataView(buffer);
    var isBinary = buffer.byteLength >= 84 && buffer.byteLength === 84 + view.getUint32(80, true)*50;
    if (isBinary) {
      var n = view.getUint32(80, true);
      var tris = new Float32Array(n*9);
      for (var i = 0, o = 84; i < n; i++, o += 50) {
        for (var k = 0; k < 9; k++) {
          tris[i*9+k] = view.getFloat32(o+12+k*4, true);   // skip the normal
        }
      }
      return tris;
    }
    var text = new TextDecoder().decode(buffer);
    var numbers = [];
    var re = /vertex\s+(\S+)\s+(\S+)\s+(\S+)/g, m;
    while ((m = re.exec(text)) !== null) {
      numbers.push(+m[1], +m[2], +m[3]);
    }
    return numbers.length ? new Float32Array(numbers) : null;
  }

  /** Centres the model on its bounding box and scales it to fit the view. */
  function prepare(tris) {
    var lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (var i = 0; i < tris.length; i += 3) {
      for (var k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], tris[i+k]);
        hi[k] = Math.max(hi[k], tris[i+k]);
      }
    }
    var centre = [(lo[0]+hi[0])/2, (lo[1]+hi[1])/2, (lo[2]+hi[2])/2];
    var radius = Math.hypot(hi[0]-lo[0], hi[1]-lo[1], hi[2]-lo[2])/2;
    var scale = (SIZE*0.46)/radius;
    var out = new Float32Array(tris.length);
    for (var j = 0; j < tris.length; j += 3) {
      out[j] = (tris[j]-centre[0])*scale;
      out[j+1] = (tris[j+1]-centre[1])*scale;
      out[j+2] = (tris[j+2]-centre[2])*scale;
    }
    return out;
  }

  /**
   * The renderer of one model: a `<g>` with as many polygons as the model
   * has triangles, reused every frame. Yaw turns around the model's
   * vertical (z) axis, pitch around the screen's horizontal axis; the
   * screen's y is -z (the model stands upright). Back faces are hidden,
   * the rest sorted by depth and shaded by the angle to the light.
   */
  function Renderer(svg, tris) {
    this.tris = tris;
    this.group = document.createElementNS(SVG_NS, 'g');
    this.group.setAttribute('transform', 'translate('+SIZE/2+' '+SIZE/2+')');
    svg.appendChild(this.group);
    this.polygons = [];
    for (var i = 0; i < tris.length/9; i++) {
      var polygon = document.createElementNS(SVG_NS, 'polygon');
      this.group.appendChild(polygon);
      this.polygons.push(polygon);
    }
    this.faces = [];
  }

  Renderer.prototype.render = function(yaw, pitch) {
    var tris = this.tris;
    var cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    var faces = this.faces;
    faces.length = 0;
    var p = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (var i = 0; i < tris.length; i += 9) {
      for (var v = 0; v < 3; v++) {
        var x = tris[i+v*3], y = tris[i+v*3+1], z = tris[i+v*3+2];
        var rx = x*cy - y*sy, ry = x*sy + y*cy;          // yaw: x right, y away
        p[v][0] = rx;
        p[v][1] = -(z*cp - ry*sp);                        // screen y down
        p[v][2] = ry*cp + z*sp;                           // depth: bigger = farther
      }
      var ax = p[1][0]-p[0][0], ay = p[1][1]-p[0][1], az = p[1][2]-p[0][2];
      var bx = p[2][0]-p[0][0], by = p[2][1]-p[0][1], bz = p[2][2]-p[0][2];
      var nx = ay*bz - az*by, ny = az*bx - ax*bz, nz = ax*by - ay*bx;
      if (nz >= 0) {
        continue;                                          // back face (the camera looks along +depth)
      }
      var l = Math.hypot(nx, ny, nz) || 1;
      var lit = Math.max(0, -(nx*LIGHT[0] + ny*LIGHT[1] + nz*LIGHT[2])/l);
      var shade = Math.round(90 + 165*lit);
      faces.push({
        depth: p[0][2] + p[1][2] + p[2][2],
        points: p[0][0].toFixed(1)+','+p[0][1].toFixed(1)+' '+p[1][0].toFixed(1)+','+p[1][1].toFixed(1)+' '+p[2][0].toFixed(1)+','+p[2][1].toFixed(1),
        fill: 'rgb('+shade+','+shade+','+shade+')'
      });
    }
    faces.sort(function(a, b) { return b.depth - a.depth; });
    var polygons = this.polygons;
    for (var f = 0; f < polygons.length; f++) {
      var polygon = polygons[f];
      if (f < faces.length) {
        polygon.setAttribute('points', faces[f].points);
        polygon.setAttribute('fill', faces[f].fill);
        polygon.setAttribute('stroke', faces[f].fill);
        polygon.setAttribute('stroke-width', '0.5');
        polygon.removeAttribute('visibility');
      } else {
        polygon.setAttribute('visibility', 'hidden');
      }
    }
  };

  function setup(figure) {
    var src = figure.getAttribute('data-src');
    var name = src.split('/').pop();
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 '+SIZE+' '+SIZE);
    svg.setAttribute('class', 'stl-view');
    figure.insertBefore(svg, figure.firstChild);
    var caption = figure.querySelector('figcaption') || figure.appendChild(document.createElement('figcaption'));
    var link = document.createElement('a');
    link.href = src;
    link.setAttribute('download', name);
    link.textContent = '⬇ '+name;
    caption.appendChild(document.createTextNode(' '));
    caption.appendChild(link);

    fetch(src).then(function(r) {
      if (!r.ok) {
        throw new Error(r.status);
      }
      return r.arrayBuffer();
    }).then(function(buffer) {
      var tris = parseStl(buffer);
      if (!tris) {
        throw new Error('not an STL');
      }
      var renderer = new Renderer(svg, prepare(tris));
      var yaw = 0.6, pitch = PITCH, dragging = null, dirty = false;

      function frame() {
        if (dirty) {
          renderer.render(yaw, pitch);
          dirty = false;
        }
      }
      function pointOf(e) {
        var t = e.touches ? e.touches[0] : e;
        return [t.clientX, t.clientY];
      }
      function down(e) {
        dragging = pointOf(e);
        e.preventDefault();
      }
      function move(e) {
        if (!dragging) {
          return;
        }
        var q = pointOf(e);
        yaw += (q[0]-dragging[0])*0.01;
        pitch += (q[1]-dragging[1])*0.01;
        dragging = q;
        if (!dirty) {
          dirty = true;
          requestAnimationFrame(frame);                    // one render per animation frame at most
        }
        e.preventDefault();
      }
      function up() {
        dragging = null;
      }
      svg.addEventListener('mousedown', down);
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
      svg.addEventListener('touchstart', down, {passive: false});
      svg.addEventListener('touchmove', move, {passive: false});
      svg.addEventListener('touchend', up);
      renderer.render(yaw, pitch);
    }).catch(function(err) {
      svg.innerHTML = '<text x="'+SIZE/2+'" y="'+SIZE/2+'" fill="#f44" text-anchor="middle" font-family="monospace">'+name+': '+err.message+'</text>';
    });
  }

  document.addEventListener('DOMContentLoaded', function() {
    var figures = document.querySelectorAll('figure.stl[data-src]');
    for (var i = 0; i < figures.length; i++) {
      setup(figures[i]);
    }
  });
})();
