(function () {
  "use strict";
  var API = "http://127.0.0.1:8787";
  var $ = function (s) { return document.querySelector(s); };
  var filled = false, misses = 0, diag = "", tried = false;
  function j(path, opt) { return fetch(API + path, opt).then(function (r) { return r.json(); }); }
  function cls(el, text, c) { el.textContent = text; el.className = c || ""; }

  function loadCfg() {
    return j("/config").then(function (c) {
      $("#email").value = c.email || ""; $("#phone").value = c.phone || ""; $("#group").value = c.group || ""; $("#link").value = c.link || ""; $("#tplNew").value = c.tplNew || ""; $("#tplDone").value = c.tplDone || ""; $("#tplFund").value = c.tplFund || ""; $("#hide").value = c.hide || "";
      var k = String(c.kinds || "new,done").split(",");
      $("#kNew").checked = k.indexOf("new") >= 0; $("#kDone").checked = k.indexOf("done") >= 0; $("#kFund").checked = k.indexOf("fund") >= 0;
      $("#pwHint").textContent = c.hasPassword ? "(সেভ করা আছে)" : "";
      filled = true;
    });
  }
  // ইঞ্জিন সাড়া না দিলে প্লাগইনকে জিজ্ঞেস করে কারণ দেখানো
  function tryStart() {
    tried = true;
    var C = window.Capacitor, P = null;
    try { P = (C && C.Plugins && C.Plugins.CapacitorNodeJS) || (C && C.registerPlugin && C.registerPlugin("CapacitorNodeJS")); } catch (err) { diag = "রোগনির্ণয়: প্লাগইন ধরা যায়নি: " + err.message; return; }
    if (!P || !P.whenReady) { diag = "রোগনির্ণয়: Capacitor/প্লাগইন পাওয়া যায়নি।"; return; }
    diag = "রোগনির্ণয়: ইঞ্জিনের অবস্থা জিজ্ঞেস করা হচ্ছে…";
    var t = new Promise(function (_, rej) { setTimeout(function () { rej(new Error("সময় শেষ")); }, 6000); });
    Promise.race([Promise.resolve(P.whenReady()), t]).then(function () {
      diag = "রোগনির্ণয়: ইঞ্জিন প্রস্তুত (Node চলছে), কিন্তু অ্যাপ 127.0.0.1:8787 এ পৌঁছাতে পারছে না — নেটওয়ার্ক/পোর্টের সমস্যা।";
    }).catch(function (err) {
      diag = "রোগনির্ণয়: ইঞ্জিন প্রস্তুত হয়নি (" + (err && (err.message || JSON.stringify(err))) + ") — Node চালু হয়নি বা শুরুতেই ক্র্যাশ করেছে।";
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
    }).catch(function (e) {
      misses++;
      if (misses > 8 && !tried) tryStart();
      cls($("#sNode"), misses > 8 ? "চালু হয়নি — অ্যাপ বন্ধ করে আবার খুলুন" : "চালু হচ্ছে…", misses > 8 ? "bad" : "warn");
      if (misses > 8) $("#log").textContent = "ইঞ্জিনের সাথে যোগাযোগ হচ্ছে না (" + e.message + ")\n" + diag;
    });
  }
  $("#save").onclick = function () {
    var k = []; if ($("#kNew").checked) k.push("new"); if ($("#kDone").checked) k.push("done"); if ($("#kFund").checked) k.push("fund");
    $("#saveMsg").textContent = "…";
    j("/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: $("#email").value, password: $("#password").value, phone: $("#phone").value, group: $("#group").value, link: $("#link").value, tplNew: $("#tplNew").value, tplDone: $("#tplDone").value, tplFund: $("#tplFund").value, hide: $("#hide").value, kinds: k.join(",") }) })
      .then(function () { $("#password").value = ""; $("#saveMsg").textContent = "✅ সেভ হয়েছে"; filled = false; tick(); })
      .catch(function (e) { $("#saveMsg").textContent = "সেভ হয়নি: " + e.message; });
  };
  $("#reset").onclick = function () {
    if (!confirm("WhatsApp লিংক মুছে আবার পেয়ারিং করবেন?")) return;
    j("/reset", { method: "POST" }).then(tick);
  };
  tick(); setInterval(tick, 2000);
})();
