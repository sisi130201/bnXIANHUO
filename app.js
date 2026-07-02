const BINANCE_API = "https://api.binance.com";
const BINANCE_WEB_API = "https://www.binance.com";
const COINGECKO_API = "https://api.coingecko.com/api/v3";
const COINGECKO_PAGES = 4;

const form = document.querySelector("#filterForm");
const scanBtn = document.querySelector("#scanBtn");
const exportBtn = document.querySelector("#exportBtn");
const tbody = document.querySelector("#resultsBody");
const updatedAt = document.querySelector("#updatedAt");
const rangeText = document.querySelector("#rangeText");

const counters = {
  matched: document.querySelector("#matchedCount"),
  checked: document.querySelector("#checkedCount"),
  lowVolume: document.querySelector("#lowVolumeCount"),
  missingCap: document.querySelector("#missingCapCount"),
};

let currentRows = [];

function getFilters() {
  const minCapM = Number(document.querySelector("#minCap").value || 0);
  const maxCapM = Number(document.querySelector("#maxCap").value || 0);
  const minVolumeM = Number(document.querySelector("#minVolume").value || 1);
  return {
    minCap: Math.min(minCapM, maxCapM) * 1_000_000,
    maxCap: Math.max(minCapM, maxCapM) * 1_000_000,
    minCapM: Math.min(minCapM, maxCapM),
    maxCapM: Math.max(minCapM, maxCapM),
    minVolume: minVolumeM * 1_000_000,
    minVolumeM,
  };
}

function fmtUsd(value) {
  if (!Number.isFinite(value)) return "-";
  if (value >= 1_000_000_000) return `$${trim(value / 1_000_000_000)}B`;
  if (value >= 1_000_000) return `$${trim(value / 1_000_000)}M`;
  if (value >= 1_000) return `$${trim(value / 1_000)}K`;
  return `$${trim(value)}`;
}

function trim(value) {
  return Number(value.toFixed(2)).toString();
}

function fmtPrice(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "-";
  if (n >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  if (n >= 0.01) return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
  return n.toLocaleString("en-US", { maximumFractionDigits: 10 });
}

function fmtSupply(value, symbol) {
  if (!Number.isFinite(value)) return "-";
  if (value >= 1_000_000_000) return `${trim(value / 1_000_000_000)}B ${symbol}`;
  if (value >= 1_000_000) return `${trim(value / 1_000_000)}M ${symbol}`;
  if (value >= 1_000) return `${trim(value / 1_000)}K ${symbol}`;
  return `${trim(value)} ${symbol}`;
}

function fmtPercent(value) {
  if (!Number.isFinite(value)) return "-";
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${trim(value)}%`;
}

function setBusy(isBusy) {
  scanBtn.disabled = isBusy;
  scanBtn.textContent = isBusy ? "扫描中..." : "扫描 USDT 现货";
}

function setEmpty(message) {
  tbody.innerHTML = `<tr><td colspan="7" class="empty">${message}</td></tr>`;
}

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} 请求失败：${res.status}`);
  return res.json();
}

async function fetchBinanceSpot() {
  const [exchangeInfo, ticker24h] = await Promise.all([
    fetchJson(`${BINANCE_API}/api/v3/exchangeInfo`),
    fetchJson(`${BINANCE_API}/api/v3/ticker/24hr`),
  ]);

  const spotUsdtSymbols = new Set(
    exchangeInfo.symbols
      .filter((item) => {
        return (
          item.status === "TRADING" &&
          item.quoteAsset === "USDT" &&
          item.isSpotTradingAllowed === true
        );
      })
      .map((item) => item.symbol),
  );

  return ticker24h
    .filter((item) => spotUsdtSymbols.has(item.symbol))
    .map((item) => ({
      pair: item.symbol,
      base: item.symbol.replace(/USDT$/, ""),
      lastPrice: Number(item.lastPrice),
      priceChangePercent: Number(item.priceChangePercent),
      quoteVolume: Number(item.quoteVolume),
      baseVolume: Number(item.volume),
    }));
}

async function fetchBinanceProducts() {
  const payload = await fetchJson(`${BINANCE_WEB_API}/bapi/asset/v2/public/asset-service/product/get-products?includeEtf=true`);
  const products = Array.isArray(payload.data) ? payload.data : [];

  return products
    .filter((item) => item.q === "USDT" && item.s && item.b)
    .map((item) => {
      const lastPrice = Number(item.c);
      const circulatingSupply = Number(item.cs);
      const marketCap =
        Number.isFinite(lastPrice) && Number.isFinite(circulatingSupply)
          ? lastPrice * circulatingSupply
          : Number.NaN;
      return {
        pair: item.s,
        base: item.b,
        name: item.an || item.b,
        lastPrice,
        priceChangePercent: Number(item.P ?? item.p ?? item.y),
        quoteVolume: Number(item.qv),
        baseVolume: Number(item.v),
        circulatingSupply,
        marketCap,
      };
    });
}

async function fetchCoinGeckoMarkets() {
  const pages = Array.from({ length: COINGECKO_PAGES }, (_, index) => index + 1);
  const requests = pages.map((page) => {
    const params = new URLSearchParams({
      vs_currency: "usd",
      order: "market_cap_asc",
      per_page: "250",
      page: String(page),
      sparkline: "false",
      price_change_percentage: "24h",
    });
    return fetchJson(`${COINGECKO_API}/coins/markets?${params}`);
  });

  const all = (await Promise.all(requests)).flat();
  const bySymbol = new Map();
  for (const coin of all) {
    const symbol = String(coin.symbol || "").toUpperCase();
    if (!symbol || !Number.isFinite(coin.market_cap)) continue;
    const existing = bySymbol.get(symbol);
    if (!existing || coin.market_cap > existing.market_cap) bySymbol.set(symbol, coin);
  }
  return bySymbol;
}

function buildRowsFromProducts(binanceRows, filters) {
  let lowVolume = 0;
  let missingCap = 0;

  const rows = [];
  for (const row of binanceRows) {
    if (row.quoteVolume < filters.minVolume) {
      lowVolume += 1;
      continue;
    }

    if (!Number.isFinite(row.marketCap) || row.marketCap <= 0) {
      missingCap += 1;
      continue;
    }

    if (row.marketCap < filters.minCap || row.marketCap > filters.maxCap) continue;

    rows.push(row);
  }

  rows.sort((a, b) => a.marketCap - b.marketCap);
  return { rows, lowVolume, missingCap };
}

function buildRowsFromCoinGecko(binanceRows, marketBySymbol, filters) {
  let lowVolume = 0;
  let missingCap = 0;

  const rows = [];
  for (const row of binanceRows) {
    if (row.quoteVolume < filters.minVolume) {
      lowVolume += 1;
      continue;
    }

    const market = marketBySymbol.get(row.base);
    if (!market) {
      missingCap += 1;
      continue;
    }

    const marketCap = Number(market.market_cap);
    if (marketCap < filters.minCap || marketCap > filters.maxCap) continue;

    rows.push({
      ...row,
      name: market.name || row.base,
      marketCap,
      circulatingSupply: Number(market.circulating_supply),
    });
  }

  rows.sort((a, b) => a.marketCap - b.marketCap);
  return { rows, lowVolume, missingCap };
}

function renderRows(rows) {
  if (!rows.length) {
    setEmpty("没有找到符合条件的交易对。可以放宽市值区间，或稍后重新扫描。");
    return;
  }

  tbody.innerHTML = rows
    .map((row) => {
      const changeClass = row.priceChangePercent >= 0 ? "gain" : "loss";
      const href = `https://www.binance.com/zh-CN/trade/${row.base}_USDT?type=spot`;
      return `
        <tr>
          <td><a class="pair-link" href="${href}" target="_blank" rel="noopener">${row.base}_USDT</a></td>
          <td>${escapeHtml(row.name)}</td>
          <td class="num">${fmtUsd(row.marketCap)}</td>
          <td class="num">${fmtPrice(row.lastPrice)}</td>
          <td class="num ${changeClass}">${fmtPercent(row.priceChangePercent)}</td>
          <td class="num">${fmtUsd(row.quoteVolume)}</td>
          <td class="num">${fmtSupply(row.circulatingSupply, row.base)}</td>
        </tr>
      `;
    })
    .join("");
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

async function scan() {
  const filters = getFilters();
  rangeText.textContent = `区间：$${filters.minCapM}M - $${filters.maxCapM}M`;
  setBusy(true);
  setEmpty("正在请求币安现货和市值数据...");

  try {
    let binanceRows = [];
    let result;

    try {
      binanceRows = await fetchBinanceProducts();
      result = buildRowsFromProducts(binanceRows, filters);
    } catch (binanceProductError) {
      const [spotRows, marketBySymbol] = await Promise.all([
        fetchBinanceSpot(),
        fetchCoinGeckoMarkets(),
      ]);
      binanceRows = spotRows;
      result = buildRowsFromCoinGecko(spotRows, marketBySymbol, filters);
    }

    currentRows = result.rows;

    counters.matched.textContent = String(result.rows.length);
    counters.checked.textContent = String(binanceRows.length);
    counters.lowVolume.textContent = String(result.lowVolume);
    counters.missingCap.textContent = String(result.missingCap);
    updatedAt.textContent = `更新于 ${new Date().toLocaleString("zh-CN", { hour12: false })}`;
    renderRows(result.rows);
  } catch (err) {
    setEmpty(`扫描失败：${escapeHtml(err.message)}。如果直接双击打开失败，请用 start_server.bat 启动后访问本地网页。`);
  } finally {
    setBusy(false);
  }
}

function exportCsv() {
  if (!currentRows.length) {
    alert("当前没有可导出的结果。");
    return;
  }

  const header = ["交易对", "名称", "市值USD", "现价USDT", "24h涨跌%", "24h成交额USDT", "流通量"];
  const lines = currentRows.map((row) => [
    `${row.base}_USDT`,
    row.name,
    row.marketCap,
    row.lastPrice,
    row.priceChangePercent,
    row.quoteVolume,
    row.circulatingSupply,
  ]);
  const csv = [header, ...lines]
    .map((line) => line.map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(","))
    .join("\r\n");

  const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `binance_spot_marketcap_${Date.now()}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  scan();
});

exportBtn.addEventListener("click", exportCsv);

scan();
