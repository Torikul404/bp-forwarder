(function () {
  "use strict";
  var API = "http://127.0.0.1:8787";
  var $ = function (s) { return document.querySelector(s); };
  var filled = false, misses = 0;
  function j(path, opt) { return fetch(API + path, opt).then(function (r) { return r.json(); }); }
  function cls(el, text, c) { el.textContent = text; el.className = c || ""; }

  function loadCfg() {
    return j("/config").then(function (c) {
      $("#email").value = c.email || ""; $("#phone").value = c.phone || ""; $("#group").value = c.group || "";
      var k = String(c.kinds || "new,done").split(",");
      $("#kNew").checked = k.indexOf("new") >= 0; $("#kDone").checked = k.indexOf("done") >= 0;
      $("#pwHint").textContent = c.hasPassword ? "(সেভ করা আছে)" : "";
      filled = true;
    });
  }
  function tick() {
    j("/status").then(function (s) {
      misses = 0;
      cls($("#sNode"), "চলছে", "ok");
      var wa = $("#sWa"); cls(wa, s.wa, /সংযুক্ত$/.test(s.wa) ? "ok" : /ত্রুটি|ছিন্ন|লোড হয়নি|আনা যায়নি/.test(s.wa) ? "bad" : "warn");
      cls($("#sGroup"), s.group || "—", /^ঠিক/.test(s.group) ? "ok" : "warn");
      cls($("#sFeed"), s.feed, /^ঠিক/.test(s.feed) ? "ok" : /সমস্যা/.test(s.feed) ? "bad" : "warn");
      $("#sQueue").textContent = s.queue; $("#sSent").textContent = s.sent; $("#sLast").textContent = s.last || "—";
      $("#log").textContent = (s.log || []).slice().reverse().join("\n") + "\n\nফোল্ডার: " + s.base + (s.groups && s.groups.length ? "\nআপনার গ্রুপ: " + s.groups.join(", ") : "");
      $("#pairCard").hidden = !s.pairing; $("#pairCode").textContent = s.pairing || "";
      if (!filled) loadCfg().catch(function () {});
    }).catch(function () {
      misses++;
      cls($("#sNode"), misses > 3 ? "চালু হয়নি — অ্যাপ বন্ধ করে আবার খুলুন" : "চালু হচ্ছে…", misses > 3 ? "bad" : "warn");
    });
  }
  $("#save").onclick = function () {
    var k = []; if ($("#kNew").checked) k.push("new"); if ($("#kDone").checked) k.push("done");
    $("#saveMsg").textContent = "…";
    j("/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: $("#email").value, password: $("#password").value, phone: $("#phone").value, group: $("#group").value, kinds: k.join(",") }) })
      .then(function () { $("#password").value = ""; $("#saveMsg").textContent = "✅ সেভ হয়েছে"; filled = false; tick(); })
      .catch(function (e) { $("#saveMsg").textContent = "সেভ হয়নি: " + e.message; });
  };
  $("#reset").onclick = function () {
    if (!confirm("WhatsApp লিংক মুছে আবার পেয়ারিং করবেন?")) return;
    j("/reset", { method: "POST" }).then(tick);
  };
  tick(); setInterval(tick, 2000);
})();
