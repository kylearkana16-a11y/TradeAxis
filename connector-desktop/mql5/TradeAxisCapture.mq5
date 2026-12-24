//+------------------------------------------------------------------+
//| TradeAxis Capture (P2J-R1)                                        |
//| Saves ONE chart image of the traded symbol right after an entry  |
//| or exit deal of the signed-in account, for TradeAxis Connector.  |
//|                                                                  |
//| Reporting-only: no trade function, no network function, no DLL.  |
//| It writes only into this terminal's own MQL5\Files\TradeAxis     |
//| folder (the MQL5 file sandbox). TradeAxis Connector decides with |
//| a short-lived control file whether anything may be captured for  |
//| this login; without a fresh control file it captures nothing.    |
//| Algo Trading can stay OFF: this program never trades.            |
//+------------------------------------------------------------------+
#property copyright   "TradeAxis"
#property version     "1.00"
#property description "TradeAxis Capture: one chart image after each entry/exit deal of this account, for TradeAxis Connector. Never trades."

input ENUM_TIMEFRAMES InpTimeframe = PERIOD_M15; // Timeframe of a chart opened only for the capture
input int             InpWidth     = 1280;       // Image width (pixels)
input int             InpHeight    = 720;        // Image height (pixels)

#define DIR        "TradeAxis\\"
#define CAPTURES   "TradeAxis\\captures\\"
#define CONTROL    "TradeAxis\\control.txt"
#define HEARTBEAT  "TradeAxis\\capture-heartbeat.txt"
#define MAX_JOBS   32
#define WAIT_MS    10000

struct Job
  {
   ulong    deal;
   ulong    order;
   ulong    position;
   string   symbol;
   string   side;      // "entry" or "exit"
   long     chart;
   bool     temp;      // chart opened only for this capture
   int      stage;     // 0 = resolve deal, 1 = wait for chart data, 2 = wait for the image file
   ulong    started;   // GetTickCount64 at queueing
   ulong    stageAt;
   long     size;
   int      stable;
   long     capturedAt; // UTC seconds when ChartScreenShot was asked
   string   timeframe;
  };

Job      g_jobs[];
string   g_lock = "";
ulong    g_lastBeat = 0;

//--- the connector's permission for this login: entry/exit allowed until a UTC time
bool Allowed(const string side)
  {
   int h = FileOpen(CONTROL, FILE_READ | FILE_TXT | FILE_ANSI | FILE_SHARE_READ | FILE_SHARE_WRITE);
   if(h == INVALID_HANDLE)
      return false;
   string login = "";
   bool entry = false, exit = false;
   long until = 0;
   while(!FileIsEnding(h))
     {
      string line = FileReadString(h);
      int eq = StringFind(line, "=");
      if(eq <= 0)
         continue;
      string key = StringSubstr(line, 0, eq), value = StringSubstr(line, eq + 1);
      StringTrimLeft(value);
      StringTrimRight(value);
      if(key == "login")
         login = value;
      else if(key == "entry")
         entry = (value == "1");
      else if(key == "exit")
         exit = (value == "1");
      else if(key == "until")
         until = StringToInteger(value);
     }
   FileClose(h);
   if(login != IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) || until < (long)TimeGMT())
      return false;
   return side == "entry" ? entry : exit;
  }

string Timeframe(const ENUM_TIMEFRAMES period)
  {
   string name = EnumToString(period == PERIOD_CURRENT ? (ENUM_TIMEFRAMES)Period() : period);
   StringReplace(name, "PERIOD_", "");
   return name;
  }

string Base(const Job &job) { return CAPTURES + IntegerToString((long)job.deal) + "-" + job.side; }

//--- the manifest is written last, under a temporary name, then renamed: the connector never reads half a manifest
void Finish(Job &job, const string status, const string reason)
  {
   string tmp = Base(job) + ".tmp", txt = Base(job) + ".txt";
   int h = FileOpen(tmp, FILE_WRITE | FILE_TXT | FILE_ANSI);
   if(h != INVALID_HANDLE)
     {
      FileWriteString(h, "v=1\r\n");
      FileWriteString(h, "login=" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "\r\n");
      FileWriteString(h, "server=" + AccountInfoString(ACCOUNT_SERVER) + "\r\n");
      FileWriteString(h, "deal=" + IntegerToString((long)job.deal) + "\r\n");
      FileWriteString(h, "order=" + IntegerToString((long)job.order) + "\r\n");
      FileWriteString(h, "position=" + IntegerToString((long)job.position) + "\r\n");
      FileWriteString(h, "symbol=" + job.symbol + "\r\n");
      FileWriteString(h, "side=" + job.side + "\r\n");
      FileWriteString(h, "timeframe=" + job.timeframe + "\r\n");
      FileWriteString(h, "captured=" + IntegerToString(job.capturedAt > 0 ? job.capturedAt : (long)TimeGMT()) + "\r\n");
      FileWriteString(h, "status=" + status + "\r\n");
      FileWriteString(h, "reason=" + reason + "\r\n");
      FileWriteString(h, "file=" + IntegerToString((long)job.deal) + "-" + job.side + ".png\r\n");
      FileClose(h);
      FileMove(tmp, 0, txt, FILE_REWRITE);
     }
   if(job.temp && job.chart > 0)
      ChartClose(job.chart);
   job.stage = -1;
  }

int OnInit()
  {
   // One running copy per account and terminal: a second copy on another chart stays idle.
   g_lock = "TradeAxisCapture." + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN));
   if(GlobalVariableCheck(g_lock) && GlobalVariableGet(g_lock) != (double)ChartID() && ChartGetInteger((long)GlobalVariableGet(g_lock), CHART_WINDOWS_TOTAL) > 0)
     {
      Print("TradeAxis Capture already runs on another chart; this copy stays idle.");
      g_lock = "";
     }
   else
      GlobalVariableSet(g_lock, (double)ChartID());
   FolderCreate(DIR);
   FolderCreate(CAPTURES);
   EventSetMillisecondTimer(250);
   return INIT_SUCCEEDED;
  }

void OnDeinit(const int reason)
  {
   EventKillTimer();
   for(int i = 0; i < ArraySize(g_jobs); i++)
      if(g_jobs[i].temp && g_jobs[i].chart > 0)
         ChartClose(g_jobs[i].chart);
   if(g_lock != "" && GlobalVariableCheck(g_lock) && GlobalVariableGet(g_lock) == (double)ChartID())
      GlobalVariableDel(g_lock);
  }

//--- every deal added to history, including trades placed by hand, on mobile or by the server (SL, TP, stop out)
void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
  {
   if(g_lock == "" || trans.type != TRADE_TRANSACTION_DEAL_ADD || trans.deal == 0)
      return;
   int n = ArraySize(g_jobs);
   if(n >= MAX_JOBS)
      return; // bounded: a burst beyond the queue is not captured (the journal then simply has no image)
   ArrayResize(g_jobs, n + 1);
   g_jobs[n].deal = trans.deal;
   g_jobs[n].order = trans.order;
   g_jobs[n].position = trans.position;
   g_jobs[n].symbol = trans.symbol;
   g_jobs[n].side = "";
   g_jobs[n].chart = 0;
   g_jobs[n].temp = false;
   g_jobs[n].stage = 0;
   g_jobs[n].started = GetTickCount64();
   g_jobs[n].stageAt = GetTickCount64();
   g_jobs[n].size = -1;
   g_jobs[n].stable = 0;
   g_jobs[n].capturedAt = 0;
   g_jobs[n].timeframe = "";
  }

void Beat()
  {
   if(GetTickCount64() - g_lastBeat < 10000)
      return;
   g_lastBeat = GetTickCount64();
   int h = FileOpen(HEARTBEAT, FILE_WRITE | FILE_TXT | FILE_ANSI | FILE_SHARE_READ);
   if(h == INVALID_HANDLE)
      return;
   FileWriteString(h, "login=" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)) + "\r\n");
   FileWriteString(h, "time=" + IntegerToString((long)TimeGMT()) + "\r\n");
   FileWriteString(h, "version=1.00\r\n");
   FileClose(h);
  }

//--- one step of the oldest job; one image at a time keeps MT5 responsive
void OnTimer()
  {
   if(g_lock == "")
      return;
   Beat();
   if(ArraySize(g_jobs) == 0)
      return;
   Job job = g_jobs[0];
   Step(job);
   if(job.stage < 0)
      ArrayRemove(g_jobs, 0, 1);
   else
      g_jobs[0] = job;
  }

void Step(Job &job)
  {
   ulong now = GetTickCount64();
   if(job.stage == 0)
     {
      if(!HistoryDealSelect(job.deal))
        {
         HistorySelect(TimeCurrent() - 86400, TimeCurrent() + 86400);
         if(!HistoryDealSelect(job.deal))
           {
            if(now - job.started > WAIT_MS)
               job.stage = -1; // not a deal this account can see: nothing to capture
            return;
           }
        }
      long type = HistoryDealGetInteger(job.deal, DEAL_TYPE);
      if(type != DEAL_TYPE_BUY && type != DEAL_TYPE_SELL)
        {
         job.stage = -1; // balance, credit and other non-trade deals have no chart
         return;
        }
      long entry = HistoryDealGetInteger(job.deal, DEAL_ENTRY);
      job.side = (entry == DEAL_ENTRY_IN) ? "entry" : "exit";
      job.symbol = HistoryDealGetString(job.deal, DEAL_SYMBOL);
      job.order = (ulong)HistoryDealGetInteger(job.deal, DEAL_ORDER);
      job.position = (ulong)HistoryDealGetInteger(job.deal, DEAL_POSITION_ID);
      if(!Allowed(job.side) || FileIsExist(Base(job) + ".txt"))
        {
         job.stage = -1; // not consented for this login and side, or already captured
         return;
        }
      // The symbol's own chart: an open one as the owner arranged it, otherwise a temporary chart closed after the capture.
      for(long c = ChartFirst(); c >= 0; c = ChartNext(c))
         if(ChartSymbol(c) == job.symbol)
           {
            job.chart = c;
            break;
           }
      if(job.chart <= 0)
        {
         job.chart = ChartOpen(job.symbol, InpTimeframe);
         job.temp = job.chart > 0;
        }
      if(job.chart <= 0)
        {
         Finish(job, "unavailable", "chart_unavailable");
         return;
        }
      job.timeframe = Timeframe((ENUM_TIMEFRAMES)ChartPeriod(job.chart));
      job.stage = 1;
      job.stageAt = now;
      return;
     }
   if(job.stage == 1)
     {
      ENUM_TIMEFRAMES period = (ENUM_TIMEFRAMES)ChartPeriod(job.chart);
      bool ready = SeriesInfoInteger(job.symbol, period, SERIES_SYNCHRONIZED) && Bars(job.symbol, period) > 0;
      if(!ready && now - job.stageAt < 5000)
         return;
      if(!ready)
        {
         Finish(job, "unavailable", "chart_unavailable");
         return;
        }
      ChartRedraw(job.chart);
      job.capturedAt = (long)TimeGMT();
      if(!ChartScreenShot(job.chart, Base(job) + ".png", InpWidth, InpHeight, ALIGN_RIGHT))
        {
         Finish(job, "unavailable", "capture_failed");
         return;
        }
      job.stage = 2;
      job.stageAt = now;
      return;
     }
   if(job.stage == 2)
     {
      // The image is written by the terminal after the call returns: wait until it exists and its size is stable.
      string png = Base(job) + ".png";
      if(FileIsExist(png))
        {
         int h = FileOpen(png, FILE_READ | FILE_BIN | FILE_SHARE_READ | FILE_SHARE_WRITE);
         long size = -1;
         if(h != INVALID_HANDLE)
           {
            size = (long)FileSize(h);
            FileClose(h);
           }
         if(size > 0 && size == job.size)
            job.stable++;
         else
            job.stable = 0;
         job.size = size;
         if(job.stable >= 2)
           {
            Finish(job, "ok", "");
            return;
           }
        }
      if(now - job.stageAt > WAIT_MS)
         Finish(job, "unavailable", "timeout");
     }
  }
//+------------------------------------------------------------------+
