// 后台地址。优先级：URL 参数 ?api= > localStorage 里记住的 > 这里写死的值 > 同源。
// 例：index.html?api=http://192.168.1.10:8650
(function () {
  var stored = '';
  try { stored = localStorage.getItem('dt2_api') || ''; } catch (e) {}
  var fromQuery = '';
  try { fromQuery = new URLSearchParams(location.search).get('api') || ''; } catch (e) {}
  if (fromQuery) {
    try { localStorage.setItem('dt2_api', fromQuery); } catch (e) {}
  }
  window.DT2_API = (fromQuery || stored || '').replace(/\/+$/, '');
})();
