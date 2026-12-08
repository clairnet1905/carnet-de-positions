//+------------------------------------------------------------------+
//| CarnetSync.mq5 - Carnet de positions                              |
//|                                                                    |
//| LECTURE SEULE : ce programme ne passe, ne modifie et ne cloture    |
//| aucun ordre (aucune fonction de trading n'y figure). Il lit le     |
//| compte, les positions ouvertes et l'historique, et les envoie dans |
//| un Gist prive GitHub (carnet-mt5.json) que l'app lit.              |
//| Optionnel : alerte ntfy quand le niveau de marge passe sous un     |
//| seuil, et rappel ntfy avant la coupure des ordres du courtier.     |
//|                                                                    |
//| Reglages MetaTrader : Outils > Options > Expert Advisors >         |
//| « Autoriser WebRequest pour les URL listees » :                    |
//|   https://api.github.com   et   https://ntfy.sh                    |
//+------------------------------------------------------------------+
#property copyright   "Carnet de positions"
#property version     "1.02"
#property description "Lecture seule : envoie le compte, les positions et l'historique a l'app Carnet de positions (Gist prive). Aucun ordre."

input string GithubToken = "";    // Jeton GitHub (droit gist), le meme que l'app
input int    IntervalMin = 5;     // Envoi toutes les N minutes
input int    HistoryDays = 90;    // Historique envoye (jours)
input string NtfyTopic   = "";    // Canal ntfy pour l'alerte de marge (facultatif)
input double MarginAlert = 120;   // Alerte si niveau de marge sous ce % (0 = jamais)
input int    ReminderMin = 20;    // Rappel ntfy N minutes avant la coupure des ordres (0 = aucun)

#define GIST_FILE "carnet-mt5.json"
#define ID_FILE   "CarnetSync-gist.txt"

string   g_gist    = "";
datetime g_lastOk  = 0;     // heure locale du dernier envoi reussi
datetime g_lastTry = 0;     // heure locale du dernier essai
bool     g_dirty   = true;  // une transaction a eu lieu depuis le dernier envoi
bool     g_alerted = false; // alerte de marge deja envoyee (rearmee au-dessus du seuil + 5)
string   g_status  = "demarrage";
string   g_logged  = "";      // dernier etat ecrit dans le journal
string   g_remDay  = "";      // jour (heure serveur) du dernier rappel de coupure envoye

//--- Outils JSON et dates -------------------------------------------
string Esc(const string s)
  {
   string r = s;
   StringReplace(r, "\\", "\\\\");
   StringReplace(r, "\"", "\\\"");
   StringReplace(r, "\r", "\\r");
   StringReplace(r, "\n", "\\n");
   StringReplace(r, "\t", "\\t");
   return r;
  }
string Q(const string s) { return "\"" + Esc(s) + "\""; }
string N(const double v, const int d = 2) { return DoubleToString(v, d); }
string Dt(const datetime t)
  {
   string s = TimeToString(t, TIME_DATE);   // AAAA.MM.JJ
   StringReplace(s, ".", "-");
   return s;
  }
string Tm(const datetime t) { return TimeToString(t, TIME_SECONDS); }

string OpKind(const long type)
  {
   // Valeurs de ENUM_DEAL_TYPE (en chiffres : compile sur toutes les versions de MetaTrader 5)
   switch((int)type)
     {
      case 2:  return "balance";      // DEAL_TYPE_BALANCE
      case 3:  return "credit";       // DEAL_TYPE_CREDIT
      case 4:  return "charge";       // DEAL_TYPE_CHARGE
      case 5:  return "correction";   // DEAL_TYPE_CORRECTION
      case 6:  return "bonus";        // DEAL_TYPE_BONUS
      case 7: case 8: case 9: case 10: case 11: return "commission";   // DEAL_TYPE_COMMISSION…
      case 12: return "interest";     // DEAL_TYPE_INTEREST
      case 15: case 16: return "dividend";   // DEAL_DIVIDEND, DEAL_DIVIDEND_FRANKED
      case 17: return "tax";          // DEAL_TAX
     }
   return "other";
  }
string EntryTxt(const long e)
  {
   if(e == DEAL_ENTRY_IN)     return "in";
   if(e == DEAL_ENTRY_OUT)    return "out";
   if(e == DEAL_ENTRY_INOUT)  return "in/out";
   if(e == DEAL_ENTRY_OUT_BY) return "out/in";
   return "";
  }

//--- Lecture du compte (meme forme que le rapport d'historique lu par l'app)
// Seance de trading d'une action US chez le courtier (heure serveur, minutes depuis minuit) : la fin de
// session est la coupure reelle des ordres (IC Markets : quelques minutes avant la cloture de New York).
string UsSymbol()
  {
   if(StringFind(_Symbol, ".NAS") > 0 || StringFind(_Symbol, ".NYSE") > 0) return _Symbol;
   for(int i = 0; i < PositionsTotal(); i++)
     {
      string s = PositionGetSymbol(i);
      if(StringFind(s, ".NAS") > 0 || StringFind(s, ".NYSE") > 0) return s;
     }
   return "";
  }
bool UsSession(string &sym, int &fromMin, int &toMin)
  {
   sym = UsSymbol(); fromMin = -1; toMin = -1;
   if(sym == "") return false;
   MqlDateTime d; TimeToStruct(TimeTradeServer(), d);
   datetime f, t;
   for(uint k = 0; k < 10 && SymbolInfoSessionTrade(sym, (ENUM_DAY_OF_WEEK)d.day_of_week, k, f, t); k++)
     {
      int a = (int)(f / 60), b = (int)(t / 60);
      if(b <= a) continue;
      if(fromMin < 0 || a < fromMin) fromMin = a;
      if(b > toMin) toMin = b;
     }
   return toMin > 0;
  }
string Hm(const int m) { return StringFormat("%02d:%02d", m / 60, m % 60); }
string SessJson()
  {
   string sym; int f, t;
   if(!UsSession(sym, f, t)) return "";
   long off = (long)MathRound((double)(TimeTradeServer() - TimeGMT()) / 900.0) * 900;   // decalage du serveur, au quart d'heure
   return ",\"sess\":{\"sym\":" + Q(sym) + ",\"from\":" + Q(Hm(f)) + ",\"to\":" + Q(Hm(t)) + ",\"off\":" + IntegerToString(off) + "}";
  }
string BuildJson()
  {
   datetime now = TimeCurrent();                 // heure du serveur
   datetime from = now - (datetime)(HistoryDays * 86400);
   double eq = AccountInfoDouble(ACCOUNT_EQUITY), mg = AccountInfoDouble(ACCOUNT_MARGIN);
   string j = "{\"v\":1,\"src\":\"ea\",\"sent\":" + IntegerToString((long)TimeGMT())
              + ",\"acct\":" + Q(IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)))
              + ",\"gen\":{\"date\":" + Q(Dt(now)) + ",\"time\":" + Q(Tm(now)) + "}"
              + ",\"from\":" + Q(Dt(from)) + ",\"to\":" + Q(Dt(now))
              + ",\"days\":" + IntegerToString(HistoryDays)
              + ",\"sum\":{\"balance\":" + N(AccountInfoDouble(ACCOUNT_BALANCE))
              + ",\"equity\":" + N(eq) + ",\"margin\":" + N(mg)
              + ",\"free\":" + N(AccountInfoDouble(ACCOUNT_MARGIN_FREE))
              + ",\"level\":" + N(AccountInfoDouble(ACCOUNT_MARGIN_LEVEL))
              + ",\"call\":" + N(AccountInfoDouble(ACCOUNT_MARGIN_SO_CALL))
              + ",\"stopout\":" + N(AccountInfoDouble(ACCOUNT_MARGIN_SO_SO))
              + ",\"leverage\":" + IntegerToString(AccountInfoInteger(ACCOUNT_LEVERAGE))
              + ",\"currency\":" + Q(AccountInfoString(ACCOUNT_CURRENCY)) + "}"
              + SessJson();
   //--- positions ouvertes
   j += ",\"open\":[";
   int total = PositionsTotal(), k = 0;
   for(int i = 0; i < total; i++)
     {
      ulong tk = PositionGetTicket(i);
      if(tk == 0) continue;
      datetime t = (datetime)PositionGetInteger(POSITION_TIME);
      string sym = PositionGetString(POSITION_SYMBOL);
      int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      if(dg < 2) dg = 2;
      if(k++ > 0) j += ",";
      j += "{\"date\":" + Q(Dt(t)) + ",\"time\":" + Q(Tm(t)) + ",\"pos\":" + Q(IntegerToString((long)tk))
           + ",\"sym\":" + Q(sym)
           + ",\"type\":" + Q(PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY ? "buy" : "sell")
           + ",\"vol\":" + N(PositionGetDouble(POSITION_VOLUME), 4)
           + ",\"price\":" + N(PositionGetDouble(POSITION_PRICE_OPEN), dg)
           + ",\"mkt\":" + N(PositionGetDouble(POSITION_PRICE_CURRENT), dg)
           + ",\"sl\":" + N(PositionGetDouble(POSITION_SL), dg)
           + ",\"tp\":" + N(PositionGetDouble(POSITION_TP), dg)
           + ",\"swap\":" + N(PositionGetDouble(POSITION_SWAP))
           + ",\"profit\":" + N(PositionGetDouble(POSITION_PROFIT)) + "}";
     }
   j += "]";
   //--- transactions (achats, ventes) et operations du compte
   string deals = "", ops = "";
   int nd = 0, no = 0;
   if(HistorySelect(from, now + 86400))
     {
      int n = HistoryDealsTotal();
      for(int i = 0; i < n; i++)
        {
         ulong t = HistoryDealGetTicket(i);
         if(t == 0) continue;
         long type = HistoryDealGetInteger(t, DEAL_TYPE);
         datetime tm = (datetime)HistoryDealGetInteger(t, DEAL_TIME);
         string sym = HistoryDealGetString(t, DEAL_SYMBOL), cm = HistoryDealGetString(t, DEAL_COMMENT);
         double comm = HistoryDealGetDouble(t, DEAL_COMMISSION), fee = HistoryDealGetDouble(t, DEAL_FEE);
         double swap = HistoryDealGetDouble(t, DEAL_SWAP), profit = HistoryDealGetDouble(t, DEAL_PROFIT);
         string head = "{\"date\":" + Q(Dt(tm)) + ",\"time\":" + Q(Tm(tm)) + ",\"id\":" + Q(IntegerToString((long)t));
         if(type == DEAL_TYPE_BUY || type == DEAL_TYPE_SELL)
           {
            int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
            if(dg < 2) dg = 2;
            if(nd++ > 0) deals += ",";
            deals += head + ",\"sym\":" + Q(sym) + ",\"type\":" + Q(type == DEAL_TYPE_BUY ? "buy" : "sell")
                     + ",\"dir\":" + Q(EntryTxt(HistoryDealGetInteger(t, DEAL_ENTRY)))
                     + ",\"vol\":" + N(HistoryDealGetDouble(t, DEAL_VOLUME), 4)
                     + ",\"price\":" + N(HistoryDealGetDouble(t, DEAL_PRICE), dg)
                     + ",\"order\":" + Q(IntegerToString(HistoryDealGetInteger(t, DEAL_ORDER)))
                     + ",\"pos\":" + Q(IntegerToString(HistoryDealGetInteger(t, DEAL_POSITION_ID)))
                     + ",\"comm\":" + N(comm) + ",\"fee\":" + N(fee) + ",\"swap\":" + N(swap) + ",\"profit\":" + N(profit)
                     + ",\"comment\":" + Q(cm) + "}";
           }
         else if(type != 13 && type != 14)   // pas les achats et ventes annules
           {
            if(no++ > 0) ops += ",";
            ops += head + ",\"kind\":" + Q(OpKind(type)) + ",\"amount\":" + N(profit + comm + fee + swap)
                   + ",\"sym\":" + Q(sym) + ",\"pos\":" + Q(IntegerToString(HistoryDealGetInteger(t, DEAL_POSITION_ID)))
                   + ",\"comment\":" + Q(cm) + "}";
           }
        }
     }
   j += ",\"deals\":[" + deals + "],\"ops\":[" + ops + "]}";
   return j;
  }

//--- HTTP ----------------------------------------------------------
int Http(const string method, const string url, const string body, string &out, const bool github = true)
  {
   char data[], res[];
   string rh, h = "User-Agent: carnet-sync\r\n";
   if(github) h += "Accept: application/vnd.github+json\r\nAuthorization: Bearer " + GithubToken + "\r\n";
   if(body != "")
     {
      StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8);
      int sz = ArraySize(data);
      if(sz > 0 && data[sz - 1] == 0) ArrayResize(data, sz - 1);   // sans le zero final
      if(github) h += "Content-Type: application/json\r\n";
     }
   ResetLastError();
   int code = WebRequest(method, url, h, 20000, data, res, rh);
   int e = GetLastError();   // tout de suite : CharArrayToString sur une reponse vide ecrase le code (4006)
   out = ArraySize(res) > 0 ? CharArrayToString(res, 0, WHOLE_ARRAY, CP_UTF8) : "";
   if(code == -1)
     {
      if(e == 4014) g_status = "URL non autorisee : Outils > Options > Expert Advisors > ajoutez https://api.github.com et https://ntfy.sh";
      else if(e == 5203) g_status = "la requete HTTP n'aboutit pas (erreur 5203)";
      else g_status = "pas de connexion (erreur " + IntegerToString(e) + ")";
     }
   return code;
  }
// Identifiant du premier « "id":"…" » avant une position donnee (reponses compactes de l'API GitHub).
string IdBefore(const string s, const int limit)
  {
   int pos = 0, last = -1, k;
   while((k = StringFind(s, "\"id\":\"", pos)) != -1 && k < limit) { last = k; pos = k + 1; }
   if(last < 0) return "";
   int a = last + 6, b = StringFind(s, "\"", a);
   return b > a ? StringSubstr(s, a, b - a) : "";
  }
bool FindOrCreateGist()
  {
   if(g_gist != "") return true;
   int fh = FileOpen(ID_FILE, FILE_READ | FILE_TXT | FILE_ANSI);
   if(fh != INVALID_HANDLE) { g_gist = FileReadString(fh); FileClose(fh); StringTrimLeft(g_gist); StringTrimRight(g_gist); }
   if(g_gist != "") return true;
   string out;
   for(int page = 1; page <= 5 && g_gist == ""; page++)
     {
      int code = Http("GET", "https://api.github.com/gists?per_page=100&page=" + IntegerToString(page), "", out);
      if(code != 200) { if(code > 0) g_status = "GitHub refuse le jeton (HTTP " + IntegerToString(code) + ")"; return false; }
      int p = StringFind(out, "\"" + GIST_FILE + "\"");
      if(p >= 0) g_gist = IdBefore(out, p);
      if(StringFind(out, "\"id\"") < 0) break;   // page vide
     }
   if(g_gist == "")
     {
      string body = "{\"description\":\"Carnet de positions : compte MT5 (lecture seule)\",\"public\":false,\"files\":{\"" + GIST_FILE + "\":{\"content\":\"{}\"}}}";
      int code = Http("POST", "https://api.github.com/gists", body, out);
      if(code != 201) { if(code > 0) g_status = "creation du Gist refusee (HTTP " + IntegerToString(code) + ")"; return false; }
      g_gist = IdBefore(out, StringLen(out));
     }
   if(g_gist == "") { g_status = "Gist introuvable"; return false; }
   fh = FileOpen(ID_FILE, FILE_WRITE | FILE_TXT | FILE_ANSI);
   if(fh != INVALID_HANDLE) { FileWriteString(fh, g_gist); FileClose(fh); }
   return true;
  }
bool Push()
  {
   g_lastTry = TimeLocal();
   if(StringLen(GithubToken) < 20) { g_status = "collez votre jeton GitHub dans les reglages du programme (onglet Entrees)"; return false; }
   if(!FindOrCreateGist()) return false;
   string content = BuildJson(), out;
   string body = "{\"files\":{\"" + GIST_FILE + "\":{\"content\":" + Q(content) + "}}}";
   int code = Http("PATCH", "https://api.github.com/gists/" + g_gist, body, out);
   if(code == 404) { g_gist = ""; FileDelete(ID_FILE); g_status = "Gist supprime : recree au prochain envoi"; return false; }
   if(code != 200) { if(code > 0) g_status = "envoi refuse (HTTP " + IntegerToString(code) + ")"; return false; }
   g_lastOk = TimeLocal(); g_dirty = false;
   g_status = "envoye a " + TimeToString(g_lastOk, TIME_MINUTES) + " - " + IntegerToString(PositionsTotal()) + " position(s)";
   return true;
  }
void MarginCheck()
  {
   if(MarginAlert <= 0 || StringLen(NtfyTopic) < 4) return;
   double lvl = AccountInfoDouble(ACCOUNT_MARGIN_LEVEL), mg = AccountInfoDouble(ACCOUNT_MARGIN);
   if(mg <= 0 || lvl <= 0) { g_alerted = false; return; }
   if(lvl >= MarginAlert + 5) { g_alerted = false; return; }
   if(lvl >= MarginAlert || g_alerted) return;
   char data[], res[];
   string rh, msg = "Niveau de marge " + DoubleToString(lvl, 0) + " % (seuil " + DoubleToString(MarginAlert, 0) + " %). Valeur nette "
                    + DoubleToString(AccountInfoDouble(ACCOUNT_EQUITY), 2) + ", marge libre " + DoubleToString(AccountInfoDouble(ACCOUNT_MARGIN_FREE), 2) + ".";
   StringToCharArray(msg, data, 0, WHOLE_ARRAY, CP_UTF8);
   int sz = ArraySize(data);
   if(sz > 0 && data[sz - 1] == 0) ArrayResize(data, sz - 1);
   int code = WebRequest("POST", "https://ntfy.sh/" + NtfyTopic, "Title: Marge MT5 basse\r\nPriority: high\r\nTags: warning\r\n", 15000, data, res, rh);
   if(code == 200) g_alerted = true;
  }
// Rappel ntfy une fois par jour, ReminderMin minutes avant la fin de session (coupure des ordres),
// seulement si l'action cote vraiment aujourd'hui (un cours recu il y a moins de 10 minutes).
void CutReminder()
  {
   if(ReminderMin <= 0 || StringLen(NtfyTopic) < 4) return;
   string sym; int f, t;
   if(!UsSession(sym, f, t)) return;
   datetime srv = TimeTradeServer();
   MqlDateTime d; TimeToStruct(srv, d);
   int now = d.hour * 60 + d.min, left = t - now;
   if(left <= 0 || left > ReminderMin || now < f) return;
   string day = TimeToString(srv, TIME_DATE);
   if(day == g_remDay) return;
   if(srv - (datetime)SymbolInfoInteger(sym, SYMBOL_TIME) > 600) return;   // jour ferie ou seance courte : pas de cours
   datetime lastLocal = TimeLocal() + (datetime)((left - 1) * 60 - d.sec);   // derniere minute ou un ordre passe, heure du Mac
   string msg = "IC Markets n'accepte plus d'ordre apres " + TimeToString(lastLocal, TIME_MINUTES)
                + " (heure du Mac). Ouvrez Ce soir dans l'app : stops et croisements a trancher sur le cours actuel.";
   char data[], res[];
   string rh;
   StringToCharArray(msg, data, 0, WHOLE_ARRAY, CP_UTF8);
   int sz = ArraySize(data);
   if(sz > 0 && data[sz - 1] == 0) ArrayResize(data, sz - 1);
   int code = WebRequest("POST", "https://ntfy.sh/" + NtfyTopic, "Title: Derniers ordres dans " + IntegerToString(left) + " min\r\nPriority: high\r\nTags: alarm_clock\r\n", 15000, data, res, rh);
   if(code == 200) { g_remDay = day; Print("CarnetSync : rappel de coupure envoye (", left, " min avant)"); }
  }
void Show()
  {
   Comment("Carnet de positions (lecture seule) : " + g_status);
   // Le meme etat dans le journal Experts, une seule fois par changement (sans le jeton).
   string key = StringFind(g_status, "envoye a ") == 0 ? "envoye" : g_status;
   if(key != g_logged) { g_logged = key; Print("CarnetSync : ", g_status); }
  }

//--- Evenements ----------------------------------------------------
int OnInit()
  {
   EventSetTimer(15);
   g_dirty = true;
   g_status = "premier envoi dans quelques secondes";
   Print("CarnetSync : demarre - jeton ", StringLen(GithubToken), " caracteres - ntfy ", (StringLen(NtfyTopic) >= 4 ? "oui" : "non"),
         " - Algo Trading ", (TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) ? "actif" : "inactif"));
   Show();
   return INIT_SUCCEEDED;
  }
void OnDeinit(const int reason)
  {
   EventKillTimer();
   Comment("");
  }
void OnTimer()
  {
   datetime t = TimeLocal();
   bool due = (t - g_lastOk >= IntervalMin * 60) || (g_dirty && t - g_lastTry >= 15);
   if(due && t - g_lastTry >= 15) Push();
   MarginCheck();
   CutReminder();
   Show();
  }
void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
  {
   g_dirty = true;   // envoi au prochain passage du minuteur (15 s au plus)
  }
void OnTick() { }
//+------------------------------------------------------------------+
