  // ---- All other official endpoints -------------------------------------
  // The client still asks the real CDN for store pages and friends. Instead of 404ing we
  // answer with something usable, so every screen in the game opens.
  function productPage(url) {
    var m = /\/iap\/products\/([^/?#]+)\.html/.exec(url || '');
    var sku = m ? m[1] : 'product';
    var price = (sku.match(/_(\d{2})(\d{2})USD/) || []);
    var usd = price.length ? '$' + price[1] + '.' + price[2] : '';
    var label = sku.replace(/_\d+USD$/, '').replace(/_/g, ' ');
    var title = /^Gold/i.test(label) ? '金币包' : /^Money/i.test(label) ? '金钱包' : label;
    return { status: 200, body: '<!doctype html><html><head><meta charset="utf-8">' +
      '<style>html,body{margin:0;height:100%;background:#0b0c0d;color:#e8d9ae;' +
      'font:14px/1.6 "Microsoft YaHei",sans-serif;display:flex;align-items:center;justify-content:center}' +
      '.b{text-align:center;padding:18px}.t{font-size:16px;letter-spacing:1px}.p{margin-top:6px;color:#c8a24a;font-size:22px}' +
      '.s{margin-top:4px;color:#8d949a;font-size:12px}</style></head><body><div class="b">' +
      '<div class="t">' + title + '</div><div class="p">' + (usd || '—') + '</div>' +
      '<div class="s">' + sku + '</div></div></body></html>',
      headers: { 'Content-Type': 'text/html; charset=utf-8' } };
  }

  function redeemCommand(r) {
    var u = needSession(r);
    var raw = String(r.param || r.data || r.param2 || '').trim();
    var code = raw.toUpperCase();
    var table = window.__dt2Codes || {};
    var def = table[code];
    if (!code) return fail(400, 'missing code');
    if (!def) return fail(404, 'invalid code');
    var used = (u.redeemed = u.redeemed || {});
    if (def.once !== false && used[code]) return fail(409, 'already redeemed');
    used[code] = now();
    if (def.gold) money(u).Gold = (money(u).Gold || 0) + def.gold;
    if (def.money) money(u).Money = (money(u).Money || 0) + def.money;
    (def.items || []).forEach(function (it) {
      storageItems(u).push({
        ItemID: String(it.id), Count: it.count || 1, Rank: it.rank || 1,
        Location: it.location || freePalletPos(u), IsNew: true
      });
    });
    save();
    return ok({ Gold: money(u).Gold || 0, Money: money(u).Money || 0, Code: code });
  }