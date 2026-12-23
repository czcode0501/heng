# 衡策 Quant Desk

帮你决定美股**买不买、什么价买、分几批、买多少**的本地工具。只读取数据，不会下单，也不构成投资建议。

只有两个页面：

- **首页**：今天的仓位还能不能加、我的持仓、市场温度。
- **连接券商**：连接 IBKR 后自动读取真实持仓和现金；不连接也能用，手动填写即可。

用法：搜一只美股 → 看进出场卡 → 锁定计划，之后照着执行。

## 数据从哪里来

不需要 API Key。美股价格来自 Yahoo（`yfinance`，有延迟）；连上 IBKR 后改用 IBKR。读取失败时显示“暂不可用”，不会用演示数字代替。

### 美股行情优先使用 IBKR

本机已登录 TWS 或 IB Gateway 并开启 API Socket 时，美股与美国指数（`^GSPC`、`^NDX`、`^VIX`）的报价、日线和日内K线自动改由 IBKR 读取：持仓报价、个股分析和微观数据都会切换，页面与 API 的 `source` 字段显示实际来源（`IBKR TWS`）。

- 连接只读：只请求历史K线，不下单，只允许本机回环地址；建议在 TWS 的 API 设置中保持勾选“只读 API”。
- 端口默认依次尝试 7496、7497、4001、4002，可用 `IBKR_PORT` 固定；行情连接使用 Client ID 77（`IBKR_MARKET_DATA_CLIENT_ID` 可改），被占用时自动尝试后续编号。
- TWS 未运行或单个代码没有权限时，该代码自动回退 yfinance，并标注“IBKR TWS + Yahoo Finance 回退”或“Yahoo Finance”；连接失败后 60 秒内不重复尝试。
- 需要 IBKR 官方 TWS API Python 包：安装 TWS API 后执行 `pip install <TWS API 安装目录>/source/pythonclient`。
- IBKR 日线成交量口径与 Yahoo 综合成交量不同（实测约为其 50%–90%），价格一致；成交量类指标按同一序列内的相对变化计算，绝对成交额展示会偏小。

## 连接券商

打开 <http://127.0.0.1:5173/#data-sources>。

### IBKR 只读持仓

1. 安装并登录 TWS 或 IB Gateway，在 API 设置中启用 Socket 客户端。
2. 确认本机端口。常见纸面账户端口为 `7497`，实盘 TWS 常见为 `7496`，最终以客户端设置为准。
3. 在“连接券商”页确认端口，点击“连接”。

服务端只允许 `127.0.0.1`、`localhost` 或 `::1`，不会连接用户填写的远程 IBKR 主机。官方参考：[TWS API 文档](https://www.interactivebrokers.com/campus/ibkr-api-page/twsapi-doc/)。

## 本地启动

要求：Node.js 20+、Python 3.10+。

### Windows 一键安装

下载或克隆完整项目后，双击 `setup-windows.cmd`。脚本会在项目目录创建 `.venv`、依据 `requirements.txt` 安装数据脚本依赖、执行 `npm ci`，并在当前电脑桌面生成“衡策 Quant Desk”快捷方式。之后双击快捷方式即可启动本机数据 API、网页界面并打开总览。

快捷方式只能在创建它的本机使用，因为其中必须指向该用户实际下载项目的位置。不能把你电脑上的 `.lnk` 文件直接发给其他人；每位下载者都应在自己的电脑上运行一次 `setup-windows.cmd`。Node.js 和 Python 属于系统运行环境，若电脑尚未安装，脚本会明确提示先安装对应版本，不会静默下载或执行第三方系统安装包。

### 手动安装 / macOS / Linux

```bash
python -m venv .venv
```

激活虚拟环境后安装依赖：

```bash
pip install -r requirements.txt
npm ci
```

启动数据 API：

```bash
npm run dev:api
```

在第二个终端启动前端：

```bash
npm run dev
```

打开：<http://127.0.0.1:5173/>

## 市场温度：美股总仓位上限

美股总仓位上限由市场温度决定：`min(1, 15% ÷ VIX) × (1 − 超出历史平均的回撤概率)`。持仓太集中时再往下减，不会往上加。市场择时的综合得分仍用于个股判断。结果超过 7 天未更新或无法读取时，自动退回市场择时区间并在页面说明。

市场温度用于减少回撤，不能预测涨跌，长期回报通常低于一直持有指数。

## 进出场卡与市场温度表（美股）

首页的**市场温度表**列出大盘和 11 个板块，持仓股票的温度显示在“我的持仓”里。温度是价格偏离 200 日均线的程度在自己过去 5 年里的排位：0 最冷，100 最热。

打开任何一只美股，最上面是**进出场卡**，它是个股页唯一的结论：

- 大盘、板块、个股至少两层趋势向下时分三批买，否则分两批；第一批在现价附近，其余等一般 / 较差底部，63 个交易日没等到就按当时价格买。
- 上方两个价位只作离场提醒。回放中到价就分批卖，1 年平均回报从约 23% 降到 14%。
- 跌到较差底部时提醒重新检查买入理由，不自动止损；极端底部约二十分之一会碰到。
- 卡片不能预警暴跌。盲测中 2020 年 2 月的 30 只股票全部跌穿较差底部，所以卡片会显示现有持仓再跌 35% 的损失。
- 价位每天重算，决定执行时点“锁定这份计划”，之后按固定价位跟踪；计划只保存在当前浏览器。
- 股数受现金、总仓位目标和单只 10% 上限约束。

它不判断公司值不值得买，也不预测涨跌。A 股不支持。原决策模型和投资经理已从界面移除，代码只留给回测使用。上下价位按标的自己的波动折算，每天的判断存放在 `.local/price-ruler.sqlite3`，63 个交易日后自动打分；只在衡策运行时记录。

## API

```text
GET /api/instruments/search
GET /api/quotes
GET /api/analysis
GET /api/company-research
GET /api/temperatures
GET /api/trade-plan
GET /api/data-sources
GET /api/health
POST /api/data-sources/check
POST /api/news-credentials
POST /api/broker-accounts/snapshot
POST /api/broker-accounts/quotes
```

### 公司财报与公司新闻

搜索股票后的公司研究采用可替换的数据供应商，并把“已连接、未配置、暂时失败、使用上次成功数据”分开显示：

- 美股财报与公司身份：SEC EDGAR Companyfacts + Submissions，随申报更新；不需要 API Key。Submissions 只提供行业分类、总部、历史名称和申报入口，不能自动证明产品、市场份额或护城河。生产环境应设置 `SEC_USER_AGENT`，内容包含应用名称和可联系邮箱，以符合 SEC 自动访问要求。
- 美股公司新闻：Finnhub Company News。设置 `FINNHUB_API_KEY` 后启用，页面按接口返回的刷新周期自动检查。
- 中美媒体搜索：GNews。设置 `GNEWS_API_KEY` 后启用；公开发布和商业使用必须匹配 GNews 当前订阅条款。

每位用户都需要填写自己的 API Key，项目不会内置或共享开发者密钥。可以在数据源中心填写 Finnhub 和 GNews Key，也可以设置同名环境变量；环境变量优先。网页填写的密钥只由本机 API 保存到当前操作系统用户的配置目录（Windows 为 `%APPDATA%\\HengCeQuantDesk\\credentials.json`），不会写入浏览器存储、项目仓库或接口响应。公司研究默认每 10 分钟检查一次；历史成功结果会写入 `.cache/company-research`，上游短暂失败时返回带有 `stale-fallback` 标记的最后一次成功快照。财报仍以供应商的披露更新频率为准，定时检查不会把低频披露伪装成实时财务数据。

### 开源下载后的数据来自哪里

- 价格由你电脑上的 Python 服务直接向 Yahoo 或 IBKR 读取，不经过别人的服务器。
- SEC 官方公司披露不要求 API Key；Finnhub、GNews 和 IBKR 则分别取决于使用者自己的凭证、账户权限和本机客户端。
- `setup-windows.cmd` 安装的是获取数据所需的客户端脚本和 Python 包，不会把行情数据本身打包进仓库，也不能保证第三方网站永久不变。
- 免费行情适合本地研究和开源体验，但存在限流、延迟、字段变化或临时不可用风险；系统会标记缓存与失败状态。若要面向公众提供稳定的商业网站，应部署后端、监控上游并采购允许再分发的行情与新闻授权。

只读持仓请求示例：

```json
{
  "sourceId": "ibkr",
  "config": { "host": "127.0.0.1", "port": 7497, "clientId": 18 }
}
```

响应统一包含 `sourceId`、`readOnly`、脱敏账户信息、`positions` 与 `fetchedAt`。

## 数据来源与许可边界

- [yfinance API 文档](https://ranaroussi.github.io/yfinance/reference/index.html)：支持多标的历史行情下载。
- [yfinance 使用声明](https://github.com/ranaroussi/yfinance#readme)：工具本身采用 Apache License，但 Yahoo Finance 数据面向研究、教育及个人使用，实际数据权利受 Yahoo 条款约束。

因此只适合个人使用。公开发布或商用前，请换成有授权的数据。

## 测试

```bash
npm test
npm run build
```

### 决策模型回测

修改决策模型前后，先用历史回放验证决策是否变好：

```bash
npm run backtest:quick -- --check
```

回放使用衡策自己的模型代码，每个决策点只使用当日及以前的数据，再与之后的真实走势对比；结果与 `backtest/baseline.json` 对比，并标出退步项。完整说明见 [`docs/backtest.md`](docs/backtest.md)。

测试覆盖数据规范化、评分维度、备用源切换、缓存降级、API 既有功能和前端状态渲染。

## 开源许可

仓库尚未加入项目级 `LICENSE` 文件。正式公开前，请由项目所有者选择并加入合适的开源许可证；第三方行情数据的使用条款不随代码许可证一同授权。
