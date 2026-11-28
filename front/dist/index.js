(function(){

  console.info(
    'welcome to WebViso/yestool，author：YesTool，author url: https://webviso.yestool.org'
  );

  setTimeout(function () {
    if (!document.head) return;
    // 不要用 innerHTML += 重建整个 head，否则会清掉站点已有元素上的事件监听器
    [
      ['og:site_counter_author', 'yestool'],
      ['og:site_counter_author_url', 'https://webviso.yestool.org']
    ].forEach(function (pair) {
      var meta = document.createElement('meta');
      meta.setAttribute('property', pair[0]);
      meta.setAttribute('content', pair[1]);
      document.head.appendChild(meta);
    });
  }, 500);

  // currentScript 在 type="module" 或动态插入时为 null，做一次回退查找
  const script = document.currentScript || (function () {
    var nodes = document.getElementsByTagName('script');
    for (var i = nodes.length - 1; i >= 0; i--) {
      if (nodes[i].src && nodes[i].src.indexOf('index.min.js') !== -1) return nodes[i];
    }
    return null;
  })();
  let dataBaseUrl = script && script.getAttribute('data-base-url');
  let dataPagePvId = script && script.getAttribute('data-page-pv-id');
  let dataPageUvId = script && script.getAttribute('data-page-uv-id');

  const WebViso = {};
  WebViso.version = '0.0.0';
  let BASE_API_PATH = 'https://webviso.yestool.org';

  WebViso.page_pv_id = "page_pv"; 
  WebViso.page_uv_id = "page_uv";
  if(dataBaseUrl) {
    BASE_API_PATH = dataBaseUrl;
  }
  if(dataPagePvId) {
    WebViso.page_pv_id = dataPagePvId;
  }
  if(dataPageUvId) {
    WebViso.page_uv_id = dataPageUvId;
  }

  /**
   * @description: init Fetch json from api
   * @return {Object}
   */
  WebViso.init = async function () {
    const thisPage = getLocation(window.location.href);
    const pagePvEle = document.getElementById(WebViso.page_pv_id);
    const pageUvEle = document.getElementById(WebViso.page_uv_id);
    const queryData = {
      url: thisPage.pathname,
      hostname: thisPage.hostname,
      referrer: document.referrer
    }
    if (pagePvEle) {
      queryData.pv = true;
    }
    if (pageUvEle) {
      queryData.uv = true;
    }
    await fetchJson(`${BASE_API_PATH}/api/visit`, queryData)
      .then((res) => {
        if (res.ret != 'OK') {
          console.error('WebViso.init error', res.message);
          return;
        }
        const resData = res.data;
        if (pagePvEle) {
          pagePvEle.innerText = resData.pv;
        }
        if (pageUvEle) {
          pageUvEle.innerText = resData.uv;
        }
      })
      .catch((err) => {
        console.log("WebViso.init fetch error", err);
      });
  };

  /**
   * @description: Fetch json from api
   * @param {String} url response from url
   * @return {Object}
   */
  function fetchJson(url, data) {
    return new Promise((resolve) => {
      fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(data),
      })
      .then(res => {
        return res.json();
      })
      .then(function(data) {
        resolve(data);
      })
      .catch(err => {
        console.error(err);
      });
    });
  }

  const getLocation = function(href) {
    const l = document.createElement("a");
    l.href = href;
    return l;
  };
  
  if (typeof window !== 'undefined') {
    WebViso.init();
    window.WebViso = WebViso;
  }
})();