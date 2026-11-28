  // ---- Other hosts ----
  function facebookGraph(req) {
    var token = req.query.get('access_token') || '';
    var uid = token.replace(/^offline-/, '');
    return {
      body: JSON.stringify({
        id: uid, name: 'Survivor', first_name: 'Survivor', last_name: '', gender: 'male', age_range: { min: 21 }, installed: true,
        currency: { user_currency: 'USD', currency_exchange_inverse: 1, usd_exchange_inverse: 1 },
        picture: { data: { is_silhouette: true, url: '' } }
      })
    };
  }