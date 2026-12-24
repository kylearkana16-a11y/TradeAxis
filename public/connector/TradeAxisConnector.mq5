//+------------------------------------------------------------------+
//| TradeAxis MT5 connector (P2J)                                    |
//| Read-only reporting Expert Advisor.                              |
//|                                                                  |
//| It READS account figures, open positions, pending orders and     |
//| deal history, and SENDS them to your own TradeAxis server with   |
//| WebRequest. It contains no trading function: it never places,    |
//| modifies, cancels or closes an order or a position, and it works |
//| with Algo Trading switched OFF. It never reads or sends any      |
//| password. TradeAxis CI checks this file for trading calls.       |
//+------------------------------------------------------------------+
#property copyright   "TradeAxis"
#property version     "1.00"
#property description "Read-only reporting connector for TradeAxis. No trading functions."

input string ServerUrl     = "http://127.0.0.1:3000"; // TradeAxis address (add it under Tools > Options > Expert Advisors)
input string PairingCode   = "";                      // One-time code from TradeAxis > Accounts > Connections > Connect MT5
input int    HeartbeatSecs = 60;                      // Heartbeat interval in seconds (15-600)
input bool   CaptureCharts = false;                   // Save chart-only screenshots at entry/exit to MQL5\Files\TradeAxis\captures (local only)

#define TA_PROTOCOL   1
#define TA_PAGE       1000
#define TA_TIMEOUT_MS 10000

string   g_token     = "";
long     g_seq       = 0;
datetime g_cursor    = 0;      // newest deal time the server confirmed (server time)
bool     g_backfill  = false;  // full history sent at least once
long     g_login     = 0;      // paired login
string   g_server    = "";     // paired server
string   g_status    = "Starting";
datetime g_nextBeat  = 0;
datetime g_nextTry   = 0;
int      g_failures  = 0;
bool     g_dirty     = true;   // trade activity since the last send
uint     g_lastEvent = 0;
bool     g_fullSync  = true;   // resend from the cursor minus 7 days (start, reconnect, "Sync now")
bool     g_approved  = false;  // the server answered "active": the owner approved this account

//--- state file per account: MQL5\Files\TradeAxis\<login>_<server>.state
string StateFile()
  {
   string server = AccountInfoString(ACCOUNT_SERVER);
   StringReplace(server, " ", "_");
   StringReplace(server, "\\", "_");
   StringReplace(server, "/", "_");
   StringReplace(server, ":", "_");
   return "TradeAxis\\" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "_" + server + ".state";
  }

void LoadState()
  {
   g_token = ""; g_seq = 0; g_cursor = 0; g_backfill = false; g_login = 0; g_server = "";
   int h = FileOpen(StateFile(), FILE_READ | FILE_TXT | FILE_ANSI);
   if(h == INVALID_HANDLE) return;
   g_token    = FileReadString(h);
   g_seq      = StringToInteger(FileReadString(h));
   g_cursor   = (datetime)StringToInteger(FileReadString(h));
   g_backfill = FileReadString(h) == "1";
   g_login    = StringToInteger(FileReadString(h));
   g_server   = FileReadString(h);
   FileClose(h);
  }

void SaveState()
  {
   int h = FileOpen(StateFile(), FILE_WRITE | FILE_TXT | FILE_ANSI);
   if(h == INVALID_HANDLE) { g_status = "Cannot write the state file"; return; }
   FileWriteString(h, g_token + "\n");
   FileWriteString(h, IntegerToString(g_seq) + "\n");
   FileWriteString(h, IntegerToString((long)g_cursor) + "\n");
   FileWriteString(h, (g_backfill ? "1" : "0") + "\n");
   FileWriteString(h, IntegerToString(g_login) + "\n");
   FileWriteString(h, g_server + "\n");
   FileClose(h);
  }

//--- JSON helpers
string Esc(string s)
  {
   string out = "";
   for(int i = 0; i < StringLen(s); i++)
     {
      ushort c = StringGetCharacter(s, i);
      if(c == '"') out += "\\\"";
      else if(c == '\\') out += "\\\\";
      else if(c < 32) out += " ";
      else out += ShortToString(c);
     }
   return out;
  }
string Q(string s) { return "\"" + Esc(s) + "\""; }
string Num(double v, int digits)
  {
   string s = DoubleToString(v, digits);
   if(StringFind(s, ".") >= 0)
     {
      while(StringLen(s) > 1 && StringGetCharacter(s, StringLen(s) - 1) == '0') s = StringSubstr(s, 0, StringLen(s) - 1);
      if(StringGetCharacter(s, StringLen(s) - 1) == '.') s = StringSubstr(s, 0, StringLen(s) - 1);
     }
   if(s == "-0") s = "0";
   return Q(s);
  }
string Money(double v) { return Q(DoubleToString(v, 2)); }
string Level(double v, int digits) { return v > 0 ? Num(v, digits) : "null"; }
string Mt5Time(datetime t) { return Q(TimeToString(t, TIME_DATE | TIME_SECONDS)); }
string IsoUtc(datetime t)
  {
   string s = TimeToString(t, TIME_DATE | TIME_SECONDS);
   StringReplace(s, ".", "-");
   StringReplace(s, " ", "T");
   return s + "Z";
  }
string Uuid()
  {
   string hex = "0123456789abcdef", out = "";
   for(int i = 0; i < 32; i++)
     {
      int v = MathRand() % 16;
      if(i == 12) v = 4;
      if(i == 16) v = 8 + (v % 4);
      out += StringSubstr(hex, v, 1);
      if(i == 7 || i == 11 || i == 15 || i == 19) out += "-";
     }
   return out;
  }
string JsonValue(string body, string key)
  {
   int at = StringFind(body, "\"" + key + "\":");
   if(at < 0) return "";
   at += StringLen(key) + 3;
   if(StringGetCharacter(body, at) == '"')
     {
      int end = StringFind(body, "\"", at + 1);
      return end < 0 ? "" : StringSubstr(body, at + 1, end - at - 1);
     }
   int end = at;
   while(end < StringLen(body) && StringFind(",}", StringSubstr(body, end, 1)) < 0) end++;
   return StringSubstr(body, at, end - at);
  }

//--- what the terminal reports
string Identity()
  {
   long tm = AccountInfoInteger(ACCOUNT_TRADE_MODE);
   long mm = AccountInfoInteger(ACCOUNT_MARGIN_MODE);
   string trade = tm == ACCOUNT_TRADE_MODE_DEMO ? "demo" : tm == ACCOUNT_TRADE_MODE_CONTEST ? "contest" : "real";
   string margin = mm == ACCOUNT_MARGIN_MODE_RETAIL_HEDGING ? "hedging" : mm == ACCOUNT_MARGIN_MODE_RETAIL_NETTING ? "netting" : "exchange";
   return "{\"login\":" + Q(IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN))) + ",\"server\":" + Q(AccountInfoString(ACCOUNT_SERVER)) +
          ",\"company\":" + Q(AccountInfoString(ACCOUNT_COMPANY)) + ",\"currency\":" + Q(AccountInfoString(ACCOUNT_CURRENCY)) +
          ",\"tradeMode\":" + Q(trade) + ",\"marginMode\":" + Q(margin) + "}";
  }
string Terminal()
  {
   int offset = (int)(MathRound((double)(TimeTradeServer() - TimeGMT()) / 900.0) * 15);
   return "{\"build\":" + IntegerToString(TerminalInfoInteger(TERMINAL_BUILD)) + ",\"connected\":" +
          (TerminalInfoInteger(TERMINAL_CONNECTED) ? "true" : "false") + ",\"offsetMinutes\":" + IntegerToString(offset) + "}";
  }
string Account()
  {
   double level = AccountInfoDouble(ACCOUNT_MARGIN_LEVEL);
   return "{\"balance\":" + Money(AccountInfoDouble(ACCOUNT_BALANCE)) + ",\"equity\":" + Money(AccountInfoDouble(ACCOUNT_EQUITY)) +
          ",\"profit\":" + Money(AccountInfoDouble(ACCOUNT_PROFIT)) + ",\"margin\":" + Money(AccountInfoDouble(ACCOUNT_MARGIN)) +
          ",\"freeMargin\":" + Money(AccountInfoDouble(ACCOUNT_MARGIN_FREE)) + ",\"marginLevel\":" +
          (AccountInfoDouble(ACCOUNT_MARGIN) > 0 ? Money(level) : "null") + ",\"credit\":" + Money(AccountInfoDouble(ACCOUNT_CREDIT)) + "}";
  }
string Positions()
  {
   string out = "[";
   for(int i = 0; i < PositionsTotal(); i++)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      string symbol = PositionGetString(POSITION_SYMBOL);
      int digits = (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS);
      if(StringLen(out) > 1) out += ",";
      out += "{\"ticket\":" + Q(IntegerToString(PositionGetInteger(POSITION_IDENTIFIER))) + ",\"symbol\":" + Q(symbol) +
             ",\"type\":" + Q(PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? "buy" : "sell") +
             ",\"volume\":" + Num(PositionGetDouble(POSITION_VOLUME), 8) + ",\"priceOpen\":" + Num(PositionGetDouble(POSITION_PRICE_OPEN), digits) +
             ",\"time\":" + Mt5Time((datetime)PositionGetInteger(POSITION_TIME)) + ",\"priceCurrent\":" + Num(PositionGetDouble(POSITION_PRICE_CURRENT), digits) +
             ",\"sl\":" + Level(PositionGetDouble(POSITION_SL), digits) + ",\"tp\":" + Level(PositionGetDouble(POSITION_TP), digits) +
             ",\"profit\":" + Money(PositionGetDouble(POSITION_PROFIT)) + ",\"swap\":" + Money(PositionGetDouble(POSITION_SWAP)) + "}";
     }
   return out + "]";
  }
string OrderTypeName(long type)
  {
   switch((int)type)
     {
      case ORDER_TYPE_BUY_LIMIT: return "buy_limit";
      case ORDER_TYPE_SELL_LIMIT: return "sell_limit";
      case ORDER_TYPE_BUY_STOP: return "buy_stop";
      case ORDER_TYPE_SELL_STOP: return "sell_stop";
      case ORDER_TYPE_BUY_STOP_LIMIT: return "buy_stop_limit";
      case ORDER_TYPE_SELL_STOP_LIMIT: return "sell_stop_limit";
     }
   return "";
  }
string OrderStateName(long state)
  {
   switch((int)state)
     {
      case ORDER_STATE_STARTED: return "started";
      case ORDER_STATE_PLACED: return "placed";
      case ORDER_STATE_PARTIAL: return "partial";
      case ORDER_STATE_REQUEST_ADD: return "request_add";
      case ORDER_STATE_REQUEST_MODIFY: return "request_modify";
      case ORDER_STATE_REQUEST_CANCEL: return "request_cancel";
     }
   return "";
  }
string Orders()
  {
   string out = "[";
   for(int i = 0; i < OrdersTotal(); i++)
     {
      ulong ticket = OrderGetTicket(i);
      if(ticket == 0) continue;
      string type = OrderTypeName(OrderGetInteger(ORDER_TYPE));
      string state = OrderStateName(OrderGetInteger(ORDER_STATE));
      if(type == "" || state == "") continue; // market orders in execution and close-by orders are not pending orders
      string symbol = OrderGetString(ORDER_SYMBOL);
      int digits = (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS);
      datetime expires = (datetime)OrderGetInteger(ORDER_TIME_EXPIRATION);
      if(StringLen(out) > 1) out += ",";
      out += "{\"ticket\":" + Q(IntegerToString((long)ticket)) + ",\"symbol\":" + Q(symbol) + ",\"type\":" + Q(type) +
             ",\"volume\":" + Num(OrderGetDouble(ORDER_VOLUME_CURRENT), 8) + ",\"price\":" + Num(OrderGetDouble(ORDER_PRICE_OPEN), digits) +
             ",\"stopLimit\":" + Level(OrderGetDouble(ORDER_PRICE_STOPLIMIT), digits) + ",\"sl\":" + Level(OrderGetDouble(ORDER_SL), digits) +
             ",\"tp\":" + Level(OrderGetDouble(ORDER_TP), digits) + ",\"state\":" + Q(state) +
             ",\"time\":" + Mt5Time((datetime)OrderGetInteger(ORDER_TIME_SETUP)) + ",\"expiration\":" + (expires > 0 ? Mt5Time(expires) : "null") + "}";
     }
   return out + "]";
  }
string DealTypeName(long type)
  {
   switch((int)type)
     {
      case DEAL_TYPE_BUY: return "buy";
      case DEAL_TYPE_SELL: return "sell";
      case DEAL_TYPE_BALANCE: return "balance";
      case DEAL_TYPE_CREDIT: return "credit";
      case DEAL_TYPE_CHARGE: return "charge";
      case DEAL_TYPE_CORRECTION: return "correction";
      case DEAL_TYPE_BONUS: return "bonus";
      case DEAL_TYPE_COMMISSION: return "commission";
      case DEAL_TYPE_COMMISSION_DAILY: return "commission_daily";
      case DEAL_TYPE_COMMISSION_MONTHLY: return "commission_monthly";
      case DEAL_TYPE_COMMISSION_AGENT_DAILY: return "agent_commission_daily";
      case DEAL_TYPE_COMMISSION_AGENT_MONTHLY: return "agent_commission_monthly";
      case DEAL_TYPE_INTEREST: return "interest";
      case DEAL_TYPE_BUY_CANCELED: return "buy_canceled";
      case DEAL_TYPE_SELL_CANCELED: return "sell_canceled";
      case DEAL_DIVIDEND: return "dividend";
      case DEAL_DIVIDEND_FRANKED: return "dividend_franked";
      case DEAL_TAX: return "tax";
     }
   return "";
  }
string DealReasonName(long reason)
  {
   switch((int)reason)
     {
      case DEAL_REASON_CLIENT: return "client";
      case DEAL_REASON_MOBILE: return "mobile";
      case DEAL_REASON_WEB: return "web";
      case DEAL_REASON_EXPERT: return "expert";
      case DEAL_REASON_SL: return "sl";
      case DEAL_REASON_TP: return "tp";
      case DEAL_REASON_SO: return "so";
      case DEAL_REASON_ROLLOVER: return "rollover";
      case DEAL_REASON_VMARGIN: return "vmargin";
      case DEAL_REASON_SPLIT: return "split";
      case DEAL_REASON_CORPORATE_ACTION: return "corporate_action";
     }
   return "";
  }
//--- MT5's own money to the order's stop or target. Only when reliable: the symbol's profit currency is the account
//--- currency (no conversion rate involved), or the deal happened in the last 2 minutes (today's rate is the entry rate).
string PlannedMoney(string symbol, long dealType, double volume, double price, double level, datetime when)
  {
   if(level <= 0) return "null";
   bool sameCurrency = SymbolInfoString(symbol, SYMBOL_CURRENCY_PROFIT) == AccountInfoString(ACCOUNT_CURRENCY);
   if(!sameCurrency && TimeTradeServer() - when > 120) return "null";
   double result = 0;
   ENUM_ORDER_TYPE side = dealType == DEAL_TYPE_BUY ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   if(!OrderCalcProfit(side, symbol, volume, price, level, result)) return "null";
   result = MathAbs(result);
   return result >= 0.01 ? Money(result) : "null";
  }
string Deal(ulong ticket)
  {
   long type = HistoryDealGetInteger(ticket, DEAL_TYPE);
   string typeName = DealTypeName(type);
   if(typeName == "") return "";
   string symbol = HistoryDealGetString(ticket, DEAL_SYMBOL);
   int digits = symbol == "" ? 5 : (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS);
   long entry = HistoryDealGetInteger(ticket, DEAL_ENTRY);
   string entryName = entry == DEAL_ENTRY_IN ? "in" : entry == DEAL_ENTRY_OUT ? "out" : entry == DEAL_ENTRY_INOUT ? "inout" : "outby";
   bool trade = type == DEAL_TYPE_BUY || type == DEAL_TYPE_SELL;
   datetime when = (datetime)HistoryDealGetInteger(ticket, DEAL_TIME);
   double volume = HistoryDealGetDouble(ticket, DEAL_VOLUME), price = HistoryDealGetDouble(ticket, DEAL_PRICE);
   double sl = HistoryDealGetDouble(ticket, DEAL_SL), tp = HistoryDealGetDouble(ticket, DEAL_TP);
   string risk = "null", reward = "null";
   if(trade && entry == DEAL_ENTRY_IN)
     {
      risk = PlannedMoney(symbol, type, volume, price, sl, when);
      reward = PlannedMoney(symbol, type, volume, price, tp, when);
     }
   string reason = DealReasonName(HistoryDealGetInteger(ticket, DEAL_REASON));
   long order = HistoryDealGetInteger(ticket, DEAL_ORDER), position = HistoryDealGetInteger(ticket, DEAL_POSITION_ID);
   return "{\"ticket\":" + Q(IntegerToString((long)ticket)) + ",\"order\":" + (order > 0 ? Q(IntegerToString(order)) : "null") +
          ",\"position\":" + (position > 0 ? Q(IntegerToString(position)) : "null") + ",\"time\":" + Mt5Time(when) + ",\"type\":" + Q(typeName) +
          ",\"entry\":" + (trade ? Q(entryName) : "null") + ",\"symbol\":" + (trade ? Q(symbol) : "null") +
          ",\"volume\":" + Num(volume, 8) + ",\"price\":" + Num(price, digits) + ",\"profit\":" + Money(HistoryDealGetDouble(ticket, DEAL_PROFIT)) +
          ",\"commission\":" + Money(HistoryDealGetDouble(ticket, DEAL_COMMISSION)) + ",\"swap\":" + Money(HistoryDealGetDouble(ticket, DEAL_SWAP)) +
          ",\"fee\":" + Money(HistoryDealGetDouble(ticket, DEAL_FEE)) + ",\"sl\":" + Level(sl, digits) + ",\"tp\":" + Level(tp, digits) +
          ",\"reason\":" + (reason == "" ? "null" : Q(reason)) + ",\"riskMoney\":" + risk + ",\"rewardMoney\":" + reward + "}";
  }

//--- transport
int Post(string path, string json, string &body)
  {
   char data[], result[];
   string headers = "Content-Type: application/json\r\n";
   if(g_token != "") headers += "Authorization: Bearer " + g_token + "\r\n";
   StringToCharArray(json, data, 0, WHOLE_ARRAY, CP_UTF8);
   ArrayResize(data, ArraySize(data) - 1); // without the terminating zero
   string resultHeaders;
   ResetLastError();
   int code = WebRequest("POST", ServerUrl + path, headers, TA_TIMEOUT_MS, data, result, resultHeaders);
   body = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   if(code == -1)
     {
      int error = GetLastError();
      g_status = error == 4014 ? "Add " + ServerUrl + " under Tools > Options > Expert Advisors > Allow WebRequest" : "TradeAxis unreachable (error " + IntegerToString(error) + ")";
     }
   return code;
  }

bool IsLocalOrHttps(string url)
  {
   return StringFind(url, "https://") == 0 || StringFind(url, "http://127.0.0.1") == 0 || StringFind(url, "http://localhost") == 0;
  }

void Pair()
  {
   string code = PairingCode;
   StringTrimLeft(code); StringTrimRight(code);
   if(code == "") { g_status = "Not paired: create a pairing code in TradeAxis"; return; }
   string json = "{\"v\":" + IntegerToString(TA_PROTOCOL) + ",\"code\":" + Q(code) + ",\"identity\":" + Identity() + ",\"terminal\":" + Terminal() + "}";
   string body;
   string saved = g_token;
   g_token = "";
   int http = Post("/api/connector/v1/pair", json, body);
   if(http == 200 && JsonValue(body, "token") != "")
     {
      g_token = JsonValue(body, "token");
      g_seq = 0; g_cursor = 0; g_backfill = false;
      g_login = AccountInfoInteger(ACCOUNT_LOGIN);
      g_server = AccountInfoString(ACCOUNT_SERVER);
      SaveState();
      g_status = "Paired: approve this account in TradeAxis";
      g_fullSync = true;
     }
   else
     {
      g_token = saved;
      if(http > 0) g_status = "Pairing refused: " + JsonValue(body, "error");
     }
  }

//--- one message: heartbeat, or state plus a page of deals
bool Send(bool withData, string deals, datetime from, datetime to, bool complete, string &body)
  {
   g_seq++;
   SaveState(); // the sequence is saved before sending, so a restart never reuses it
   string json = "{\"v\":" + IntegerToString(TA_PROTOCOL) + ",\"batchId\":" + Q(Uuid()) + ",\"seq\":" + IntegerToString(g_seq) +
                 ",\"sentAt\":" + Q(IsoUtc(TimeGMT())) + ",\"identity\":" + Identity() + ",\"terminal\":" + Terminal() + ",\"account\":" + Account();
   if(withData)
      json += ",\"positions\":" + Positions() + ",\"orders\":" + Orders() + ",\"deals\":" + deals +
              ",\"history\":{\"from\":" + Mt5Time(from) + ",\"to\":" + Mt5Time(to) + ",\"complete\":" + (complete ? "true" : "false") + "}";
   json += "}";
   int http = Post("/api/connector/v1/sync", json, body);
   if(http == 200 || http == 202)
     {
      string status = JsonValue(body, "status");
      bool approved = status == "active";
      if(approved && !g_approved) g_fullSync = true; // first answer after approval: send everything
      g_approved = approved;
      g_status = approved ? "Connected" : "Paired: waiting for approval in TradeAxis";
      return true;
     }
   if(http == 401) { g_token = ""; SaveState(); g_status = "Revoked or not paired: create a new pairing code in TradeAxis"; }
   else if(http > 0) g_status = "Refused (" + IntegerToString(http) + "): " + JsonValue(body, "error");
   return false;
  }

void Sync()
  {
   string body;
   if(!g_approved || (!g_dirty && !g_fullSync))
     {
      // Before approval only heartbeats: no account data leaves the terminal until the owner approved it.
      if(Send(false, "", 0, 0, false, body)) Ok(body); else Fail();
      return;
     }
   datetime now = TimeTradeServer();
   datetime from = !g_backfill ? 0 : g_cursor - (g_fullSync ? 7 * 86400 : 3600);
   if(from < 0) from = 0;
   if(!HistorySelect(from, now + 86400)) { g_status = "History not available yet"; Fail(); return; }
   int total = HistoryDealsTotal();
   int sent = 0;
   do
     {
      string deals = "[";
      int count = 0;
      datetime last = from;
      for(; sent < total && count < TA_PAGE; sent++)
        {
         ulong ticket = HistoryDealGetTicket(sent);
         if(ticket == 0) continue;
         string deal = Deal(ticket);
         if(deal == "") continue;
         if(count > 0) deals += ",";
         deals += deal;
         count++;
         datetime when = (datetime)HistoryDealGetInteger(ticket, DEAL_TIME);
         if(when > last) last = when;
        }
      deals += "]";
      bool complete = sent >= total;
      if(!Send(true, deals, from, complete ? now : last, complete, body)) { Fail(); return; }
      if(!g_approved) { Ok(body); return; } // approval was withdrawn meanwhile: stop, keep the backfill pending
      if(complete) { g_backfill = true; g_cursor = now; }
      SaveState();
     }
   while(sent < total);
   g_dirty = false;
   g_fullSync = false;
   Ok(body);
  }

void Ok(string body)
  {
   g_failures = 0;
   int poll = (int)StringToInteger(JsonValue(body, "poll"));
   int beat = MathMax(15, MathMin(600, poll > 0 ? MathMax(poll, HeartbeatSecs) : HeartbeatSecs));
   g_nextBeat = TimeLocal() + beat;
   if(JsonValue(body, "syncRequested") == "true") g_fullSync = true;
  }

void Fail()
  {
   g_failures = MathMin(g_failures + 1, 6);
   int delay = MathMin(600, 15 * (1 << g_failures)) + MathRand() % 15; // exponential backoff with jitter, at most 10 minutes
   g_nextTry = TimeLocal() + delay;
  }

//--- chart-only screenshots, saved locally when the owner switched CaptureCharts on
void Capture(ulong position, string symbol, string side)
  {
   if(!CaptureCharts) return;
   for(long chart = ChartFirst(); chart >= 0; chart = ChartNext(chart))
     {
      if(ChartSymbol(chart) != symbol) continue;
      string name = "TradeAxis\\captures\\" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "_" + IntegerToString((long)position) + "_" + side + ".png";
      if(!ChartScreenShot(chart, name, 1280, 720, ALIGN_RIGHT)) Print("TradeAxis: chart capture failed for position ", position, " (", GetLastError(), ")");
      return;
     }
   Print("TradeAxis: no open ", symbol, " chart to capture for position ", position);
  }

//--- the paired account must be the one the terminal is signed in to
bool SameAccount()
  {
   return g_token != "" && g_login == AccountInfoInteger(ACCOUNT_LOGIN) && g_server == AccountInfoString(ACCOUNT_SERVER);
  }

int OnInit()
  {
   if(!IsLocalOrHttps(ServerUrl)) { Alert("TradeAxis: use https:// or this PC's address (http://127.0.0.1)."); return INIT_PARAMETERS_INCORRECT; }
   MathSrand((uint)(GetTickCount() ^ (uint)TimeLocal()));
   LoadState();
   if(g_token != "" && !SameAccount()) { g_token = ""; g_status = "This terminal is signed in to another account: pair it separately"; }
   if(g_token == "") Pair();
   g_fullSync = true;
   g_nextBeat = 0;
   EventSetTimer(5);
   Comment("TradeAxis: ", g_status);
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   Comment("");
  }

void OnTimer()
  {
   if(!SameAccount())
     {
      // Account switched or not paired: never send another account's data.
      if(g_token != "" || TimeLocal() >= g_nextTry) { LoadState(); if(!SameAccount()) { g_token = ""; if(PairingCode != "" && TimeLocal() >= g_nextTry) { Pair(); if(g_token == "") Fail(); } } }
      Comment("TradeAxis: ", g_status);
      return;
     }
   if(TimeLocal() < g_nextTry) return;
   bool eventDue = g_dirty && GetTickCount() - g_lastEvent > 2000; // events are batched for 2 seconds
   if(eventDue || g_fullSync || TimeLocal() >= g_nextBeat) Sync();
   Comment("TradeAxis: ", g_status, g_failures > 0 ? " (retrying)" : "");
  }

void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
  {
   // Only notes that something changed; the next timer tick reads and reports. Nothing is ever sent to the trade server.
   g_dirty = true;
   g_lastEvent = GetTickCount();
   if(trans.type == TRADE_TRANSACTION_DEAL_ADD && CaptureCharts && HistoryDealSelect(trans.deal))
     {
      long entry = HistoryDealGetInteger(trans.deal, DEAL_ENTRY);
      Capture(trans.position, trans.symbol, entry == DEAL_ENTRY_IN ? "entry" : "exit");
     }
  }
//+------------------------------------------------------------------+
