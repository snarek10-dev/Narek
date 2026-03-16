/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, Component, createContext, useContext } from 'react';
import { 
  auth, 
  db 
} from './firebase';
import { 
  signInWithPopup, 
  GoogleAuthProvider, 
  onAuthStateChanged, 
  signOut,
  User as FirebaseUser
} from 'firebase/auth';
import { 
  doc, 
  setDoc, 
  getDoc, 
  onSnapshot, 
  collection, 
  query, 
  where, 
  orderBy, 
  limit, 
  addDoc, 
  serverTimestamp, 
  runTransaction,
  getDocs
} from 'firebase/firestore';
import { 
  Wallet, 
  Send, 
  ArrowDownLeft, 
  History, 
  LogOut, 
  Search, 
  CreditCard, 
  Plus, 
  User,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowRight,
  CircleDollarSign,
  Apple,
  Eye,
  EyeOff,
  Languages,
  ChevronRight
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { translations, Language } from './translations';

// Language Context
const LanguageContext = React.createContext<{
  language: Language;
  setLanguage: (lang: Language) => void;
  t: typeof translations['en'];
}>({
  language: 'en',
  setLanguage: () => {},
  t: translations.en,
});

const useLanguage = () => React.useContext(LanguageContext);

// Types
enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  balance: number;
  createdAt: any;
}

interface Card {
  id: string;
  ownerUid: string;
  cardNumber: string;
  cardHolder: string;
  expiry: string;
  type: string;
  balance: number;
}

interface Transaction {
  id: string;
  fromUid: string;
  toUid: string;
  amount: number;
  type: 'send' | 'receive';
  status: 'pending' | 'completed' | 'failed';
  timestamp: any;
  note?: string;
  otherPartyEmail?: string;
}

class ErrorBoundary extends Component<any, any> {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error: any) {
    return { hasError: true, error };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error("Uncaught error:", error, errorInfo);
  }

  render() {
    const { t } = (this as any).props;
    if (this.state.hasError) {
      let message = t.somethingWentWrong;
      try {
        const parsed = JSON.parse(this.state.error.message);
        if (parsed.error && parsed.error.includes("Missing or insufficient permissions")) {
          message = t.permissionError;
        }
      } catch (e) {
        // Not a JSON error
      }

      return (
        <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6 text-center">
          <div className="bg-white p-10 rounded-[2.5rem] shadow-2xl max-w-md w-full border border-slate-100">
            <div className="bg-red-50 text-red-500 w-20 h-20 rounded-3xl flex items-center justify-center mx-auto mb-8 rotate-3">
              <AlertCircle className="w-10 h-10" />
            </div>
            <h1 className="text-3xl font-black mb-4 tracking-tight text-slate-900">{t.error}</h1>
            <p className="text-slate-500 mb-10 font-medium leading-relaxed">{message}</p>
            <button 
              onClick={() => window.location.reload()}
              className="w-full bg-brand-600 text-white py-5 rounded-2xl font-bold hover:bg-brand-700 transition-all shadow-xl shadow-brand-600/20 active:scale-[0.98]"
            >
              {t.reloadApp}
            </button>
          </div>
        </div>
      );
    }

    return (this as any).props.children;
  }
}

export default function App() {
  const [language, setLanguage] = useState<Language>(() => {
    const saved = localStorage.getItem('swiftpay_lang');
    return (saved as Language) || 'en';
  });

  useEffect(() => {
    localStorage.setItem('swiftpay_lang', language);
  }, [language]);

  const t = translations[language];

  return (
    <LanguageContext.Provider value={{ language, setLanguage, t }}>
      <ErrorBoundary t={t}>
        <AppContent />
      </ErrorBoundary>
    </LanguageContext.Provider>
  );
}

function AppContent() {
  const { t, language, setLanguage } = useLanguage();
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'send' | 'receive' | 'history' | 'cards' | 'add-money' | 'find' | 'profile'>('dashboard');
  
  // Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (firebaseUser) {
        // Ensure user profile exists
        const userRef = doc(db, 'users', firebaseUser.uid);
        const userSnap = await getDoc(userRef);
        
        if (!userSnap.exists()) {
          const newProfile = {
            uid: firebaseUser.uid,
            email: firebaseUser.email || '',
            displayName: firebaseUser.displayName || 'User',
            balance: 1000, // Starting balance for demo
            createdAt: serverTimestamp(),
          };
          await setDoc(userRef, newProfile).catch(error => handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`));
        }
      }
      setLoading(false);
    });
    return unsubscribe;
  }, []);

  // Profile listener
  useEffect(() => {
    if (!user) return;
    const path = `users/${user.uid}`;
    const unsubscribe = onSnapshot(doc(db, 'users', user.uid), (doc) => {
      if (doc.exists()) {
        setProfile(doc.data() as UserProfile);
      }
    }, (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    });
    return unsubscribe;
  }, [user]);

  // Cards listener
  useEffect(() => {
    if (!user) return;
    const path = 'cards';
    const q = query(collection(db, 'cards'), where('ownerUid', '==', user.uid));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      setCards(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Card)));
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    });
    return unsubscribe;
  }, [user]);

  // Transactions listener
  useEffect(() => {
    if (!user) return;
    const path = 'transactions';
    const q = query(
      collection(db, 'transactions'),
      where('fromUid', '==', user.uid),
      orderBy('timestamp', 'desc'),
      limit(20)
    );
    const q2 = query(
      collection(db, 'transactions'),
      where('toUid', '==', user.uid),
      orderBy('timestamp', 'desc'),
      limit(20)
    );

    const unsub1 = onSnapshot(q, (snapshot) => {
      const sent = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data(), type: 'send' } as Transaction));
      setTransactions(prev => {
        const filtered = prev.filter(t => t.type !== 'send');
        return [...filtered, ...sent].sort((a, b) => b.timestamp?.seconds - a.timestamp?.seconds);
      });
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    });

    const unsub2 = onSnapshot(q2, (snapshot) => {
      const received = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data(), type: 'receive' } as Transaction));
      setTransactions(prev => {
        const filtered = prev.filter(t => t.type !== 'receive');
        return [...filtered, ...received].sort((a, b) => b.timestamp?.seconds - a.timestamp?.seconds);
      });
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    });

    return () => { unsub1(); unsub2(); };
  }, [user]);

  const handleLogin = async () => {
    const provider = new GoogleAuthProvider();
    try {
      await signInWithPopup(auth, provider);
    } catch (error) {
      console.error('Login failed:', error);
    }
  };

  const handleLogout = () => signOut(auth);

  if (loading) {
    return (
      <div className="min-h-screen bg-brand-50 flex items-center justify-center">
        <Loader2 className="w-12 h-12 text-brand-600 animate-spin" />
      </div>
    );
  }

  if (!user) {
    return <LoginScreen onLogin={handleLogin} />;
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans">
      {/* Header */}
      <header className="bg-white border-b border-slate-200 p-4 sticky top-0 z-50 backdrop-blur-md bg-white/80">
        <div className="max-w-4xl mx-auto flex justify-between items-center">
          <div className="flex items-center gap-3">
            <div className="bg-brand-600 p-2 rounded-xl shadow-lg shadow-brand-600/20">
              <CircleDollarSign className="text-white w-6 h-6" />
            </div>
            <h1 className="text-2xl font-black tracking-tighter text-slate-900">{t.appName}</h1>
          </div>
          <div className="flex items-center gap-4">
            <div className="hidden sm:block text-right">
              <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{t.welcome}</p>
              <p className="font-bold text-slate-900">{profile?.displayName}</p>
            </div>
            <button 
              onClick={() => setActiveTab('profile')}
              className="w-10 h-10 bg-slate-100 rounded-full flex items-center justify-center hover:bg-slate-200 transition-colors border border-slate-200"
            >
              <User className="w-5 h-5 text-slate-600" />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto p-4 pb-24">
        <AnimatePresence mode="wait">
          {activeTab === 'dashboard' && (
            <motion.div
              key="dashboard"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="space-y-6"
            >
              {/* Balance Card */}
              <div className="bg-slate-900 rounded-[2.5rem] p-8 text-white shadow-2xl relative overflow-hidden group">
                <div className="absolute top-0 right-0 w-80 h-80 bg-brand-600/20 rounded-full -mr-40 -mt-40 blur-3xl group-hover:bg-brand-600/30 transition-colors duration-500" />
                <div className="absolute bottom-0 left-0 w-64 h-64 bg-indigo-600/10 rounded-full -ml-32 -mb-32 blur-3xl" />
                
                <div className="relative z-10">
                  <div className="flex justify-between items-start mb-8">
                    <div>
                      <p className="text-slate-400 text-xs font-bold uppercase tracking-[0.2em] mb-2">{t.balance}</p>
                      <h2 className="text-5xl font-black tracking-tighter">
                        ${profile?.balance?.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                      </h2>
                    </div>
                    <div className="bg-white/10 backdrop-blur-md p-3 rounded-2xl border border-white/10">
                      <Wallet className="w-6 h-6 text-brand-300" />
                    </div>
                  </div>
                  
                  <div className="flex gap-4">
                    <button 
                      onClick={() => setActiveTab('send')}
                      className="flex-1 bg-white text-slate-950 py-4 rounded-2xl font-bold flex items-center justify-center gap-2 hover:bg-slate-50 transition-all hover:scale-[1.02] active:scale-[0.98] shadow-lg shadow-white/5"
                    >
                      <Send className="w-5 h-5" /> {t.send}
                    </button>
                    <button 
                      onClick={() => setActiveTab('receive')}
                      className="flex-1 bg-white/10 backdrop-blur-md text-white py-4 rounded-2xl font-bold flex items-center justify-center gap-2 hover:bg-white/20 transition-all hover:scale-[1.02] active:scale-[0.98] border border-white/10"
                    >
                      <ArrowDownLeft className="w-5 h-5" /> {t.receive}
                    </button>
                  </div>
                </div>
              </div>

              {/* Quick Actions */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <QuickAction 
                  icon={<CreditCard />} 
                  label={t.cards} 
                  color="bg-purple-100 text-purple-600" 
                  onClick={() => setActiveTab('cards')}
                />
                <QuickAction 
                  icon={<Plus />} 
                  label={t.addMoney} 
                  color="bg-emerald-100 text-emerald-600" 
                  onClick={() => setActiveTab('add-money')}
                />
                <QuickAction 
                  icon={<Search />} 
                  label={t.find || "Find"} 
                  color="bg-orange-100 text-orange-600" 
                  onClick={() => setActiveTab('find')}
                />
                <QuickAction 
                  icon={<User />} 
                  label={t.profile} 
                  color="bg-blue-100 text-blue-600" 
                  onClick={() => setActiveTab('profile')}
                />
              </div>

              {/* Recent Transactions */}
              <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100">
                <div className="flex justify-between items-center mb-6">
                  <h3 className="text-lg font-bold">{t.recentActivity}</h3>
                  <button 
                    onClick={() => setActiveTab('history')}
                    className="text-blue-600 text-sm font-bold hover:underline"
                  >
                    {t.viewAll || "View All"}
                  </button>
                </div>
                <div className="space-y-4">
                  {transactions.length === 0 ? (
                    <div className="text-center py-8 text-slate-400">
                      <History className="w-12 h-12 mx-auto mb-2 opacity-20" />
                      <p>{t.noTransactions}</p>
                    </div>
                  ) : (
                    transactions.slice(0, 5).map((t) => (
                      <TransactionItem key={t.id} transaction={t} currentUid={user!.uid} />
                    ))
                  )}
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'send' && (
            <SendMoneyScreen 
              onBack={() => setActiveTab('dashboard')} 
              currentProfile={profile!} 
              cards={cards}
            />
          )}

          {activeTab === 'receive' && (
            <ReceiveMoneyScreen 
              onBack={() => setActiveTab('dashboard')} 
              profile={profile!} 
            />
          )}

          {activeTab === 'history' && (
            <HistoryScreen 
              onBack={() => setActiveTab('dashboard')} 
              transactions={transactions} 
              currentUid={user.uid}
            />
          )}

          {activeTab === 'cards' && (
            <CardsScreen onBack={() => setActiveTab('dashboard')} cards={cards} profile={profile!} />
          )}

          {activeTab === 'add-money' && (
            <AddMoneyScreen onBack={() => setActiveTab('dashboard')} profile={profile!} />
          )}

          {activeTab === 'find' && (
            <FindUsersScreen onBack={() => setActiveTab('dashboard')} onSend={(email) => {
              setActiveTab('send');
              // We'd need to pass the email to the send screen, but for now just switching tabs
            }} />
          )}

          {activeTab === 'profile' && (
            <ProfileScreen onBack={() => setActiveTab('dashboard')} profile={profile!} onLogout={handleLogout} />
          )}
        </AnimatePresence>
      </main>

      {/* Bottom Navigation */}
      <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-200 p-2 pb-6 flex justify-around items-center z-50">
        <NavButton 
          active={activeTab === 'dashboard'} 
          onClick={() => setActiveTab('dashboard')} 
          icon={<Wallet />} 
          label={t.wallet} 
        />
        <NavButton 
          active={activeTab === 'send'} 
          onClick={() => setActiveTab('send')} 
          icon={<Send />} 
          label={t.send} 
        />
        <NavButton 
          active={activeTab === 'receive'} 
          onClick={() => setActiveTab('receive')} 
          icon={<ArrowDownLeft />} 
          label={t.receive} 
        />
        <NavButton 
          active={activeTab === 'history'} 
          onClick={() => setActiveTab('history')} 
          icon={<History />} 
          label={t.transactions} 
        />
      </nav>
    </div>
  );
}

// Components

function LoginScreen({ onLogin }: { onLogin: () => void }) {
  const { t, setLanguage, language } = useLanguage();
  
  return (
    <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center p-6 text-white overflow-hidden relative">
      {/* Background Elements */}
      <div className="absolute top-0 left-0 w-full h-full pointer-events-none overflow-hidden">
        <div className="absolute top-[-10%] left-[-10%] w-[50%] h-[50%] bg-brand-600/20 rounded-full blur-[120px]" />
        <div className="absolute bottom-[-10%] right-[-10%] w-[60%] h-[60%] bg-indigo-600/20 rounded-full blur-[150px]" />
        <div className="absolute top-[20%] right-[10%] w-[30%] h-[30%] bg-fuchsia-600/10 rounded-full blur-[100px]" />
      </div>

      <div className="absolute top-6 right-6 z-50">
        <div className="flex gap-2 bg-white/5 backdrop-blur-md p-1 rounded-full border border-white/10">
          {(['en', 'ru', 'hy'] as const).map((lang) => (
            <button
              key={lang}
              onClick={() => setLanguage(lang)}
              className={`px-4 py-1.5 rounded-full text-xs font-bold transition-all ${
                language === lang 
                  ? 'bg-white text-slate-950 shadow-lg' 
                  : 'text-white/60 hover:text-white hover:bg-white/5'
              }`}
            >
              {lang.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      
      <motion.div 
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", damping: 15 }}
        className="relative mb-12"
      >
        <div className="absolute inset-0 bg-brand-600 blur-2xl opacity-40 animate-pulse" />
        <div className="relative bg-white p-6 rounded-[2.5rem] shadow-2xl">
          <CircleDollarSign className="w-16 h-16 text-brand-600" />
        </div>
      </motion.div>
      
      <div className="text-center relative z-10">
        <motion.h1 
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.2 }}
          className="text-6xl font-black mb-4 tracking-tighter bg-gradient-to-b from-white to-white/60 bg-clip-text text-transparent"
        >
          {t.appName}
        </motion.h1>
        
        <motion.p 
          initial={{ y: 20, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.3 }}
          className="text-slate-400 text-center max-w-xs mb-16 text-lg font-medium leading-relaxed"
        >
          {t.tagline}
        </motion.p>
      </div>
      
      <motion.div
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ delay: 0.4 }}
        className="flex flex-col gap-4 w-full max-w-xs relative z-10"
      >
        <motion.button
          whileHover={{ scale: 1.02, y: -2 }}
          whileTap={{ scale: 0.98 }}
          onClick={onLogin}
          className="bg-white text-slate-950 px-8 py-4.5 rounded-2xl font-bold text-lg shadow-[0_20px_40px_-10px_rgba(255,255,255,0.2)] hover:bg-slate-50 transition-all flex items-center justify-center gap-3"
        >
          <img src="https://www.google.com/favicon.ico" alt="Google" className="w-5 h-5" />
          {t.loginWithGoogle}
        </motion.button>

        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.6 }}
          className="text-center mt-4"
        >
          <p className="text-slate-500 text-sm">
            {t.noAccount} <button onClick={onLogin} className="text-white font-bold underline decoration-brand-600 underline-offset-4 hover:text-brand-400 transition-colors">{t.signUp}</button>
          </p>
        </motion.div>
      </motion.div>
      
      <motion.div 
        initial={{ opacity: 0 }}
        animate={{ opacity: 0.4 }}
        transition={{ delay: 0.8 }}
        className="mt-20 flex gap-10"
      >
        <div className="flex flex-col items-center gap-2">
          <div className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center border border-white/10">
            <CheckCircle2 className="w-5 h-5 text-brand-400" />
          </div>
          <span className="text-[10px] uppercase font-bold tracking-[0.2em] text-slate-400">Secure</span>
        </div>
        <div className="flex flex-col items-center gap-2">
          <div className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center border border-white/10">
            <CheckCircle2 className="w-5 h-5 text-brand-400" />
          </div>
          <span className="text-[10px] uppercase font-bold tracking-[0.2em] text-slate-400">Instant</span>
        </div>
        <div className="flex flex-col items-center gap-2">
          <div className="w-10 h-10 rounded-full bg-white/5 flex items-center justify-center border border-white/10">
            <CheckCircle2 className="w-5 h-5 text-brand-400" />
          </div>
          <span className="text-[10px] uppercase font-bold tracking-[0.2em] text-slate-400">Global</span>
        </div>
      </motion.div>
    </div>
  );
}

function QuickAction({ icon, label, color, onClick }: { icon: React.ReactNode, label: string, color: string, onClick?: () => void }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-3 group">
      <div className={`${color} p-5 rounded-3xl shadow-sm group-hover:shadow-xl group-hover:shadow-brand-600/10 transition-all duration-300 group-hover:-translate-y-1.5 border border-white`}>
        {React.cloneElement(icon as React.ReactElement, { className: 'w-7 h-7' })}
      </div>
      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest group-hover:text-brand-600 transition-colors">{label}</span>
    </button>
  );
}

function NavButton({ active, onClick, icon, label }: { active: boolean, onClick: () => void, icon: React.ReactNode, label: string }) {
  return (
    <button 
      onClick={onClick}
      className={`flex flex-col items-center gap-1.5 px-6 py-2 rounded-2xl transition-all duration-300 ${active ? 'text-brand-600 bg-brand-50' : 'text-slate-400 hover:text-slate-600'}`}
    >
      <div className={`transition-transform duration-300 ${active ? 'scale-110' : 'group-hover:scale-110'}`}>
        {React.cloneElement(icon as React.ReactElement, { className: 'w-6 h-6' })}
      </div>
      <span className={`text-[9px] font-black uppercase tracking-[0.15em] ${active ? 'opacity-100' : 'opacity-60'}`}>{label}</span>
    </button>
  );
}

interface TransactionItemProps {
  transaction: Transaction;
  currentUid: string;
  key?: React.Key;
}

function TransactionItem({ transaction, currentUid }: TransactionItemProps) {
  const isReceived = transaction.type === 'receive';
  
  return (
    <div className="flex items-center justify-between p-4 hover:bg-slate-50 rounded-[2rem] transition-all cursor-pointer border border-transparent hover:border-slate-100 group">
      <div className="flex items-center gap-4">
        <div className={`p-4 rounded-2xl transition-transform group-hover:scale-110 ${isReceived ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
          {isReceived ? <ArrowDownLeft className="w-6 h-6" /> : <Send className="w-6 h-6" />}
        </div>
        <div>
          <p className="font-bold text-slate-900 text-sm">
            {isReceived ? 'Received Money' : 'Sent Money'}
          </p>
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">
            {transaction.timestamp?.toDate().toLocaleDateString()} • {transaction.status}
          </p>
        </div>
      </div>
      <div className="text-right">
        <p className={`text-lg font-black tracking-tight ${isReceived ? 'text-emerald-600' : 'text-slate-900'}`}>
          {isReceived ? '+' : '-'}${transaction.amount.toFixed(2)}
        </p>
        {transaction.note && <p className="text-[10px] text-slate-400 font-medium italic mt-0.5">{transaction.note}</p>}
      </div>
    </div>
  );
}

function SendMoneyScreen({ onBack, currentProfile, cards }: { onBack: () => void, currentProfile: UserProfile, cards: Card[] }) {
  const { t } = useLanguage();
  const [recipientEmail, setRecipientEmail] = useState('');
  const [recipientName, setRecipientName] = useState('');
  const [recipientCard, setRecipientCard] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [paymentSource, setPaymentSource] = useState<'wallet' | string>('wallet');
  const [sending, setSending] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!recipientEmail && !recipientCard) || !amount) return;
    
    const sendAmount = parseFloat(amount);
    if (isNaN(sendAmount) || sendAmount <= 0) {
      setError(t.invalidAmount);
      return;
    }

    // Check balance of selected source
    if (paymentSource === 'wallet') {
      if (sendAmount > currentProfile.balance) {
        setError(t.insufficientBalance);
        return;
      }
    } else {
      const selectedCard = cards.find(c => c.id === paymentSource);
      if (selectedCard && sendAmount > selectedCard.balance) {
        setError(t.insufficientBalance);
        return;
      }
    }

    setSending(true);
    setError('');

    try {
      let recipientUid = '';
      let recipientData: UserProfile | null = null;

      if (recipientEmail) {
        // Find recipient by email
        const usersRef = collection(db, 'users');
        const q = query(usersRef, where('email', '==', recipientEmail.toLowerCase().trim()));
        const querySnapshot = await getDocs(q);

        if (!querySnapshot.empty) {
          const recipientDoc = querySnapshot.docs[0];
          recipientData = recipientDoc.data() as UserProfile;
          recipientUid = recipientData.uid;
        }
      }

      if (recipientUid === currentProfile.uid) {
        throw new Error(t.selfTransferError);
      }

      // Transaction
      await runTransaction(db, async (transaction) => {
        const senderRef = doc(db, 'users', currentProfile.uid);
        
        // Update sender source
        if (paymentSource === 'wallet') {
          const senderSnap = await transaction.get(senderRef);
          const currentBalance = senderSnap.data().balance;
          transaction.update(senderRef, { balance: currentBalance - sendAmount });
        } else {
          const cardRef = doc(db, 'cards', paymentSource);
          const cardSnap = await transaction.get(cardRef);
          const currentCardBalance = cardSnap.data().balance;
          transaction.update(cardRef, { balance: currentCardBalance - sendAmount });
        }

        // Update receiver if they exist in system
        if (recipientUid) {
          const receiverRef = doc(db, 'users', recipientUid);
          const receiverSnap = await transaction.get(receiverRef);
          const currentReceiverBalance = receiverSnap.data().balance;
          transaction.update(receiverRef, { balance: currentReceiverBalance + sendAmount });
        }

        // Record transaction
        const transRef = doc(collection(db, 'transactions'));
        transaction.set(transRef, {
          fromUid: currentProfile.uid,
          toUid: recipientUid || 'EXTERNAL',
          amount: sendAmount,
          status: 'completed',
          timestamp: serverTimestamp(),
          note: note || '',
          paymentMethod: paymentSource,
          recipientName: recipientName || recipientEmail || 'Unknown',
          recipientCardNumber: recipientCard || ''
        });
      }).catch(error => handleFirestoreError(error, OperationType.WRITE, 'transactions/users'));

      setSuccess(true);
    } catch (err: any) {
      if (err.message && err.message.includes("Missing or insufficient permissions")) {
        handleFirestoreError(err, OperationType.WRITE, 'transactions/users');
      }
      setError(err.message || t.error);
    } finally {
      setSending(false);
    }
  };

  if (success) {
    return (
      <motion.div 
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        className="bg-white rounded-[2.5rem] p-10 text-center shadow-2xl border border-slate-100"
      >
        <div className="bg-emerald-50 text-emerald-600 w-24 h-24 rounded-full flex items-center justify-center mx-auto mb-8 shadow-inner">
          <CheckCircle2 className="w-12 h-12" />
        </div>
        <h2 className="text-3xl font-black mb-3 tracking-tight">{t.paymentSent}</h2>
        <p className="text-slate-500 mb-10 text-lg leading-relaxed">{t.transactionComplete}</p>
        <button 
          onClick={onBack}
          className="w-full bg-brand-600 text-white py-5 rounded-2xl font-bold shadow-xl shadow-brand-600/20 hover:bg-brand-700 transition-all hover:scale-[1.02] active:scale-[0.98]"
        >
          {t.backToDashboard}
        </button>
      </motion.div>
    );
  }

  return (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="bg-white rounded-[2.5rem] p-8 shadow-xl border border-slate-100"
    >
      <div className="flex items-center justify-between mb-10">
        <div className="flex items-center gap-4">
          <button onClick={onBack} className="p-3 bg-slate-100 hover:bg-slate-200 rounded-2xl transition-colors">
            <ArrowDownLeft className="w-6 h-6 rotate-45 text-slate-600" />
          </button>
          <h2 className="text-2xl font-black tracking-tight">{t.sendMoney}</h2>
        </div>
      </div>

      <form onSubmit={handleSend} className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-2 ml-1">{t.recipientName}</label>
            <input 
              type="text"
              value={recipientName}
              onChange={(e) => setRecipientName(e.target.value)}
              placeholder="Name Surname"
              className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-5 focus:ring-2 focus:ring-brand-500 focus:bg-white outline-none transition-all font-medium"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-2 ml-1">{t.recipientEmail}</label>
            <input 
              type="email"
              value={recipientEmail}
              onChange={(e) => setRecipientEmail(e.target.value)}
              placeholder="friend@example.com"
              className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-5 focus:ring-2 focus:ring-brand-500 focus:bg-white outline-none transition-all font-medium"
            />
          </div>
        </div>

        <div>
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-2 ml-1">{t.recipientCard}</label>
          <input 
            type="text"
            value={recipientCard}
            onChange={(e) => setRecipientCard(e.target.value)}
            placeholder="**** **** **** ****"
            className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-5 focus:ring-2 focus:ring-brand-500 focus:bg-white outline-none transition-all font-medium"
          />
        </div>

        <div>
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-2 ml-1">{t.paymentSource}</label>
          <div className="grid grid-cols-1 gap-3">
            <button
              type="button"
              onClick={() => setPaymentSource('wallet')}
              className={`flex items-center justify-between p-4 rounded-2xl border-2 transition-all ${paymentSource === 'wallet' ? 'border-brand-600 bg-brand-50' : 'border-slate-100 bg-white hover:border-slate-200'}`}
            >
              <div className="flex items-center gap-4">
                <div className={`p-3 rounded-xl ${paymentSource === 'wallet' ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                  <Wallet className="w-5 h-5" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-bold text-slate-900">{t.wallet}</p>
                  <p className="text-xs font-bold text-slate-500">${currentProfile.balance.toFixed(2)}</p>
                </div>
              </div>
              {paymentSource === 'wallet' && <div className="bg-brand-600 rounded-full p-1"><CheckCircle2 className="w-4 h-4 text-white" /></div>}
            </button>
            
            {cards.map(card => (
              <button
                key={card.id}
                type="button"
                onClick={() => setPaymentSource(card.id)}
                className={`flex items-center justify-between p-4 rounded-2xl border-2 transition-all ${paymentSource === card.id ? 'border-brand-600 bg-brand-50' : 'border-slate-100 bg-white hover:border-slate-200'}`}
              >
                <div className="flex items-center gap-4">
                  <div className={`p-3 rounded-xl ${paymentSource === card.id ? 'bg-brand-600 text-white' : 'bg-slate-100 text-slate-600'}`}>
                    <CreditCard className="w-5 h-5" />
                  </div>
                  <div className="text-left">
                    <p className="text-sm font-bold text-slate-900">{card.type} •••• {card.cardNumber.slice(-4)}</p>
                    <p className="text-xs font-bold text-slate-500">{t.balance}: ${card.balance.toFixed(2)}</p>
                  </div>
                </div>
                {paymentSource === card.id && <div className="bg-brand-600 rounded-full p-1"><CheckCircle2 className="w-4 h-4 text-white" /></div>}
              </button>
            ))}
          </div>
        </div>

        <div className="pt-4">
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-2 ml-1">{t.amount}</label>
          <div className="relative">
            <span className="absolute left-5 top-1/2 -translate-y-1/2 text-3xl font-black text-slate-400">$</span>
            <input 
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="w-full bg-slate-900 text-white border-none rounded-2xl py-6 pl-12 pr-6 text-4xl font-black focus:ring-4 focus:ring-brand-600/20 outline-none transition-all placeholder:text-slate-700"
            />
          </div>
        </div>

        {error && (
          <motion.div 
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-rose-50 text-rose-600 p-4 rounded-2xl text-sm font-bold flex items-center gap-3 border border-rose-100"
          >
            <AlertCircle className="w-5 h-5" /> {error}
          </motion.div>
        )}

        <button 
          type="submit"
          disabled={sending}
          className="w-full bg-brand-600 text-white py-5 rounded-2xl font-bold shadow-xl shadow-brand-600/20 hover:bg-brand-700 transition-all hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 disabled:hover:scale-100 flex items-center justify-center gap-3 text-lg"
        >
          {sending ? <Loader2 className="w-6 h-6 animate-spin" /> : <><Send className="w-6 h-6" /> {t.confirmSend}</>}
        </button>
      </form>
    </motion.div>
  );
}

function ReceiveMoneyScreen({ onBack, profile }: { onBack: () => void, profile: UserProfile }) {
  const { t } = useLanguage();
  return (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="bg-white rounded-[2.5rem] p-10 shadow-xl border border-slate-100 text-center"
    >
      <div className="flex items-center gap-4 mb-10 text-left">
        <button onClick={onBack} className="p-3 bg-slate-100 hover:bg-slate-200 rounded-2xl transition-colors">
          <ArrowDownLeft className="w-6 h-6 rotate-45 text-slate-600" />
        </button>
        <h2 className="text-2xl font-black tracking-tight">{t.receive}</h2>
      </div>

      <div className="bg-brand-50 p-10 rounded-[3rem] inline-block mb-10 border-2 border-dashed border-brand-200 relative">
        <div className="absolute -top-4 -right-4 bg-brand-600 text-white p-3 rounded-2xl shadow-lg">
          <CircleDollarSign className="w-6 h-6" />
        </div>
        <div className="bg-white p-6 rounded-3xl shadow-xl mb-6">
          {/* Mock QR Code */}
          <div className="w-48 h-48 bg-slate-50 rounded-2xl flex items-center justify-center relative overflow-hidden">
             <div className="grid grid-cols-8 gap-1 opacity-10">
                {Array.from({length: 64}).map((_, i) => (
                  <div key={i} className={`w-4 h-4 ${Math.random() > 0.5 ? 'bg-brand-600' : 'bg-transparent'}`} />
                ))}
             </div>
             <div className="absolute inset-0 flex items-center justify-center">
                <div className="w-16 h-16 bg-white rounded-2xl shadow-lg flex items-center justify-center border border-slate-100">
                  <CircleDollarSign className="w-10 h-10 text-brand-600" />
                </div>
             </div>
          </div>
        </div>
        <p className="text-brand-600 font-black text-sm uppercase tracking-widest">{t.scanQr}</p>
      </div>

      <div className="space-y-4 max-w-sm mx-auto">
        <div className="bg-slate-50 p-5 rounded-2xl text-left border border-slate-100">
          <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1">{t.recipientEmail}</p>
          <p className="font-bold text-slate-900">{profile.email}</p>
        </div>
        
        <button 
          onClick={() => {
            navigator.clipboard.writeText(profile.email);
            alert(t.emailCopied);
          }}
          className="w-full bg-white border-2 border-brand-600 text-brand-600 py-4 rounded-2xl font-bold hover:bg-brand-50 transition-all flex items-center justify-center gap-2"
        >
          {t.copyPaymentLink}
        </button>
      </div>
    </motion.div>
  );
}

function HistoryScreen({ onBack, transactions, currentUid }: { onBack: () => void, transactions: Transaction[], currentUid: string }) {
  const { t } = useLanguage();
  return (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="bg-white rounded-[2.5rem] p-8 shadow-xl border border-slate-100"
    >
      <div className="flex items-center gap-4 mb-10">
        <button onClick={onBack} className="p-3 bg-slate-100 hover:bg-slate-200 rounded-2xl transition-colors">
          <ArrowDownLeft className="w-6 h-6 rotate-45 text-slate-600" />
        </button>
        <h2 className="text-2xl font-black tracking-tight">{t.history}</h2>
      </div>

      <div className="space-y-3">
        {transactions.length === 0 ? (
          <div className="text-center py-20 text-slate-400">
            <div className="bg-slate-50 w-24 h-24 rounded-full flex items-center justify-center mx-auto mb-6">
              <History className="w-10 h-10 opacity-20" />
            </div>
            <p className="font-bold uppercase tracking-widest text-xs">{t.noTransactions}</p>
          </div>
        ) : (
          transactions.map((t) => (
            <TransactionItem key={t.id} transaction={t} currentUid={currentUid} />
          ))
        )}
      </div>
    </motion.div>
  );
}

function CardsScreen({ onBack, cards, profile }: { onBack: () => void, cards: Card[], profile: UserProfile }) {
  const { t } = useLanguage();
  const [showAdd, setShowAdd] = useState(false);
  const [newCard, setNewCard] = useState({ number: '', holder: '', expiry: '', type: 'Visa' });
  const [adding, setAdding] = useState(false);
  const [visibleCards, setVisibleCards] = useState<Record<string, boolean>>({});

  const toggleVisibility = (id: string) => {
    setVisibleCards(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    try {
      await addDoc(collection(db, 'cards'), {
        ownerUid: profile.uid,
        cardNumber: newCard.number,
        cardHolder: newCard.holder,
        expiry: newCard.expiry,
        type: newCard.type,
        balance: 5000 // Demo balance for new cards
      });
      setShowAdd(false);
      setNewCard({ number: '', holder: '', expiry: '', type: 'Visa' });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'cards');
    } finally {
      setAdding(false);
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="space-y-6"
    >
      <div className="flex items-center justify-between mb-8">
        <div className="flex items-center gap-4">
          <button onClick={onBack} className="p-3 bg-white hover:bg-slate-100 rounded-2xl transition-colors shadow-sm">
            <ArrowDownLeft className="w-6 h-6 rotate-45 text-slate-600" />
          </button>
          <h2 className="text-2xl font-black tracking-tight">{t.cards}</h2>
        </div>
        <button 
          onClick={() => setShowAdd(true)}
          className="bg-brand-600 text-white p-3 rounded-2xl hover:bg-brand-700 transition-all shadow-lg shadow-brand-600/20"
        >
          <Plus className="w-6 h-6" />
        </button>
      </div>

      <div className="space-y-6">
        {cards.length === 0 && (
          <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-slate-900 rounded-[2.5rem] p-8 text-white shadow-2xl relative overflow-hidden aspect-[1.6/1]"
          >
            <div className="absolute top-0 right-0 w-64 h-64 bg-white/5 rounded-full -mr-32 -mt-32 blur-2xl" />
            <div className="relative z-10 flex flex-col h-full justify-between">
              <div className="flex justify-between items-start">
                <div className="bg-white/10 p-3 rounded-xl backdrop-blur-md border border-white/10">
                  <CreditCard className="w-6 h-6 text-brand-300" />
                </div>
                <div className="text-right">
                  <p className="text-slate-400 text-[10px] font-bold uppercase tracking-[0.2em] mb-1">Virtual Card</p>
                  <p className="font-black tracking-tight">GrandPay Premium</p>
                </div>
              </div>
              
              <div>
                <p className="text-slate-400 text-[10px] font-bold uppercase tracking-[0.2em] mb-2">Card Number</p>
                <p className="text-2xl font-mono tracking-[0.2em]">**** **** **** 8842</p>
              </div>

              <div className="flex gap-12">
                <div>
                  <p className="text-slate-400 text-[10px] font-bold uppercase tracking-[0.2em] mb-1">Expiry</p>
                  <p className="font-bold">12/28</p>
                </div>
                <div>
                  <p className="text-slate-400 text-[10px] font-bold uppercase tracking-[0.2em] mb-1">CVV</p>
                  <p className="font-bold">***</p>
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {cards.map(card => (
          <motion.div 
            key={card.id}
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-slate-900 rounded-[2.5rem] p-8 text-white shadow-2xl relative overflow-hidden group"
          >
            <div className="absolute top-0 right-0 w-64 h-64 bg-white/5 rounded-full -mr-32 -mt-32 blur-2xl" />
            <div className="relative z-10">
              <div className="flex justify-between items-start mb-12">
                <div>
                  <p className="text-slate-400 text-[10px] font-bold uppercase tracking-[0.2em] mb-1">{t.cardType}</p>
                  <p className="text-xl font-black tracking-tight">{card.type}</p>
                </div>
                <div className="bg-white/10 p-3 rounded-xl backdrop-blur-md border border-white/10">
                  <CreditCard className="w-6 h-6 text-brand-300" />
                </div>
              </div>
              
              <div className="mb-10">
                <p className="text-slate-400 text-[10px] font-bold uppercase tracking-[0.2em] mb-2">{t.cardNumber}</p>
                <div className="flex items-center gap-4">
                  <p className="text-2xl font-mono tracking-[0.2em]">
                    {visibleCards[card.id] ? card.cardNumber : `•••• •••• •••• ${card.cardNumber.slice(-4)}`}
                  </p>
                  <button 
                    onClick={() => toggleVisibility(card.id)}
                    className="p-2 hover:bg-white/10 rounded-lg transition-colors"
                  >
                    {visibleCards[card.id] ? <EyeOff className="w-5 h-5 opacity-60" /> : <Eye className="w-5 h-5 opacity-60" />}
                  </button>
                </div>
              </div>

              <div className="flex justify-between items-end">
                <div>
                  <p className="text-slate-400 text-[10px] font-bold uppercase tracking-[0.2em] mb-1">{t.cardHolder}</p>
                  <p className="font-bold tracking-tight">{card.cardHolder}</p>
                </div>
                <div className="text-right">
                  <p className="text-slate-400 text-[10px] font-bold uppercase tracking-[0.2em] mb-1">{t.balance}</p>
                  <p className="text-2xl font-black tracking-tighter">${card.balance.toFixed(2)}</p>
                </div>
              </div>
            </div>
          </motion.div>
        ))}
      </div>

      <AnimatePresence>
        {showAdd && (
          <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-[100] flex items-end sm:items-center justify-center p-4">
            <motion.div 
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              className="bg-white w-full max-w-md rounded-t-[3rem] sm:rounded-[3rem] p-8 shadow-2xl"
            >
              <div className="flex justify-between items-center mb-8">
                <h3 className="text-2xl font-black tracking-tight">{t.addCard}</h3>
                <button onClick={() => setShowAdd(false)} className="p-2 hover:bg-slate-100 rounded-full">
                  <Plus className="w-6 h-6 rotate-45 text-slate-400" />
                </button>
              </div>

              <form onSubmit={handleAddCard} className="space-y-6">
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-2 ml-1">{t.cardNumber}</label>
                  <input 
                    type="text"
                    value={newCard.number}
                    onChange={(e) => setNewCard({ ...newCard, number: e.target.value })}
                    placeholder="1234 5678 9012 3456"
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-5 focus:ring-2 focus:ring-brand-500 outline-none transition-all font-medium"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-2 ml-1">{t.cardHolder}</label>
                  <input 
                    type="text"
                    value={newCard.holder}
                    onChange={(e) => setNewCard({ ...newCard, holder: e.target.value })}
                    placeholder="JOHN DOE"
                    className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-5 focus:ring-2 focus:ring-brand-500 outline-none transition-all font-medium"
                  />
                </div>
                <div className="grid grid-cols-2 gap-6">
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-2 ml-1">{t.expiryDate}</label>
                    <input 
                      type="text"
                      value={newCard.expiry}
                      onChange={(e) => setNewCard({ ...newCard, expiry: e.target.value })}
                      placeholder="MM/YY"
                      className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-5 focus:ring-2 focus:ring-brand-500 outline-none transition-all font-medium"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-2 ml-1">{t.cardType}</label>
                    <select 
                      value={newCard.type}
                      onChange={(e) => setNewCard({ ...newCard, type: e.target.value })}
                      className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 px-5 focus:ring-2 focus:ring-brand-500 outline-none transition-all font-medium appearance-none"
                    >
                      <option>Visa</option>
                      <option>MasterCard</option>
                      <option>Amex</option>
                    </select>
                  </div>
                </div>
                <button 
                  type="submit"
                  disabled={adding}
                  className="w-full bg-brand-600 text-white py-5 rounded-2xl font-bold shadow-xl shadow-brand-600/20 hover:bg-brand-700 transition-all hover:scale-[1.02] active:scale-[0.98] flex items-center justify-center gap-3 text-lg"
                >
                  {adding ? <Loader2 className="w-6 h-6 animate-spin" /> : t.addCard}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

function AddMoneyScreen({ onBack, profile }: { onBack: () => void, profile: UserProfile }) {
  const [amount, setAmount] = useState('');
  const [loading, setLoading] = useState(false);
  const { t } = useLanguage();

  const handleAdd = async () => {
    const val = parseFloat(amount);
    if (isNaN(val) || val <= 0) return;

    setLoading(true);
    try {
      await runTransaction(db, async (transaction) => {
        const userRef = doc(db, 'users', profile.uid);
        const userSnap = await transaction.get(userRef);
        if (!userSnap.exists()) throw new Error('User not found');
        
        const currentBalance = userSnap.data().balance;
        transaction.update(userRef, { balance: currentBalance + val });

        // Record as a "receive" transaction from "System"
        const transRef = doc(collection(db, 'transactions'));
        transaction.set(transRef, {
          fromUid: 'SYSTEM',
          toUid: profile.uid,
          amount: val,
          status: 'completed',
          timestamp: serverTimestamp(),
          note: 'Deposit from Bank Account'
        });
      });
      onBack();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'transactions/users');
    } finally {
      setLoading(false);
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="bg-white rounded-[2.5rem] p-8 shadow-xl border border-slate-100"
    >
      <div className="flex items-center gap-4 mb-10">
        <button onClick={onBack} className="p-3 bg-slate-100 hover:bg-slate-200 rounded-2xl transition-colors">
          <ArrowDownLeft className="w-6 h-6 rotate-45 text-slate-600" />
        </button>
        <h2 className="text-2xl font-black tracking-tight">{t.addMoney}</h2>
      </div>

      <div className="space-y-8">
        <div>
          <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-3 ml-1">{t.amount}</label>
          <div className="relative">
            <span className="absolute left-5 top-1/2 -translate-y-1/2 text-3xl font-black text-slate-400">$</span>
            <input 
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              className="w-full bg-slate-900 text-white border-none rounded-2xl py-6 pl-12 pr-6 text-4xl font-black focus:ring-4 focus:ring-brand-600/20 outline-none transition-all placeholder:text-slate-700"
            />
          </div>
        </div>

        <div className="bg-brand-50 p-6 rounded-3xl flex items-center gap-5 border border-brand-100">
          <div className="bg-white p-3 rounded-2xl shadow-sm">
            <CreditCard className="text-brand-600 w-6 h-6" />
          </div>
          <div>
            <p className="font-black text-slate-900 leading-tight">Linked Bank Account</p>
            <p className="text-xs text-slate-500 font-medium">Chase Bank •••• 1234</p>
          </div>
        </div>

        <button 
          onClick={handleAdd}
          disabled={loading || !amount}
          className="w-full bg-brand-600 text-white py-5 rounded-2xl font-bold shadow-xl shadow-brand-600/20 hover:bg-brand-700 transition-all hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50 disabled:hover:scale-100 flex items-center justify-center gap-3 text-lg"
        >
          {loading ? <Loader2 className="w-6 h-6 animate-spin" /> : <Plus className="w-6 h-6" />}
          {t.confirmDeposit || 'Confirm Deposit'}
        </button>
      </div>
    </motion.div>
  );
}

function FindUsersScreen({ onBack, onSend }: { onBack: () => void, onSend: (email: string) => void }) {
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<UserProfile[]>([]);
  const [searching, setSearching] = useState(false);
  const { t } = useLanguage();

  const handleSearch = async () => {
    if (!search) return;
    setSearching(true);
    try {
      const q = query(collection(db, 'users'), where('email', '>=', search.toLowerCase()), limit(5));
      const snap = await getDocs(q);
      setResults(snap.docs.map(d => d.data() as UserProfile));
    } catch (err) {
      console.error(err);
    } finally {
      setSearching(false);
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="bg-white rounded-[2.5rem] p-8 shadow-xl border border-slate-100"
    >
      <div className="flex items-center gap-4 mb-10">
        <button onClick={onBack} className="p-3 bg-slate-100 hover:bg-slate-200 rounded-2xl transition-colors">
          <ArrowDownLeft className="w-6 h-6 rotate-45 text-slate-600" />
        </button>
        <h2 className="text-2xl font-black tracking-tight">{t.findPeople || 'Find People'}</h2>
      </div>

      <div className="flex gap-3 mb-10">
        <div className="relative flex-1">
          <Search className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
          <input 
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.searchPlaceholder || "Search by email..."}
            className="w-full bg-slate-50 border border-slate-200 rounded-2xl py-4 pl-14 pr-5 focus:ring-2 focus:ring-brand-500 outline-none transition-all font-medium"
          />
        </div>
        <button 
          onClick={handleSearch}
          className="bg-brand-600 text-white px-8 rounded-2xl font-bold hover:bg-brand-700 transition-all shadow-lg shadow-brand-600/20 active:scale-[0.95]"
        >
          {t.search || 'Search'}
        </button>
      </div>

      <div className="space-y-4">
        {searching && (
          <div className="flex justify-center py-10">
            <Loader2 className="w-10 h-10 animate-spin text-brand-600" />
          </div>
        )}
        {!searching && results.length === 0 && search && (
          <div className="text-center py-10 text-slate-400">
            <p className="font-bold uppercase tracking-widest text-xs">{t.noUsersFound || 'No users found'}</p>
          </div>
        )}
        {results.map(u => (
          <motion.div 
            key={u.uid} 
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex items-center justify-between p-5 bg-slate-50 rounded-[2rem] border border-slate-100 hover:border-brand-200 transition-all group"
          >
            <div className="flex items-center gap-4">
              <div className="bg-brand-100 p-3 rounded-2xl group-hover:bg-brand-600 group-hover:text-white transition-colors">
                <User className="w-6 h-6" />
              </div>
              <div>
                <p className="font-black text-slate-900 leading-tight">{u.displayName}</p>
                <p className="text-xs text-slate-500 font-medium">{u.email}</p>
              </div>
            </div>
            <button 
              onClick={() => onSend(u.email)}
              className="bg-white text-brand-600 px-5 py-2 rounded-xl font-bold text-sm border-2 border-brand-600 hover:bg-brand-600 hover:text-white transition-all"
            >
              {t.send || 'Send'}
            </button>
          </motion.div>
        ))}
      </div>
    </motion.div>
  );
}

function ProfileScreen({ onBack, profile, onLogout }: { onBack: () => void, profile: UserProfile, onLogout: () => void }) {
  const { t, language, setLanguage } = useLanguage();
  
  return (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="bg-white rounded-[2.5rem] p-8 shadow-xl border border-slate-100"
    >
      <div className="flex items-center gap-4 mb-10">
        <button onClick={onBack} className="p-3 bg-slate-100 hover:bg-slate-200 rounded-2xl transition-colors">
          <ArrowDownLeft className="w-6 h-6 rotate-45 text-slate-600" />
        </button>
        <h2 className="text-2xl font-black tracking-tight">{t.profile}</h2>
      </div>

      <div className="flex flex-col items-center mb-10">
        <div className="relative">
          <div className="w-28 h-28 bg-brand-50 rounded-full flex items-center justify-center mb-4 border-4 border-white shadow-xl overflow-hidden">
            <div className="absolute inset-0 bg-gradient-to-br from-brand-500/10 to-brand-600/20" />
            <User className="w-14 h-14 text-brand-600 relative z-10" />
          </div>
          <div className="absolute bottom-4 right-0 bg-emerald-500 w-6 h-6 rounded-full border-4 border-white shadow-sm" />
        </div>
        <h3 className="text-2xl font-black tracking-tight text-slate-900">{profile.displayName}</h3>
        <p className="text-slate-400 font-medium">{profile.email}</p>
      </div>

      <div className="space-y-3">
        <ProfileItem label={t.accountId} value={profile.uid} />
        <ProfileItem label={t.joined} value={profile.createdAt?.toDate().toLocaleDateString()} />
        <ProfileItem label={t.currency} value="USD ($)" />
      </div>

      <div className="mt-10 pt-10 border-t border-slate-100">
        <h4 className="text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-6 flex items-center gap-2">
          <Languages className="w-4 h-4" /> {t.language}
        </h4>
        <div className="grid grid-cols-3 gap-3">
          {(['en', 'ru', 'hy'] as const).map((lang) => (
            <button
              key={lang}
              onClick={() => setLanguage(lang)}
              className={`py-4 rounded-2xl text-xs font-black uppercase tracking-widest transition-all border-2 ${
                language === lang 
                  ? 'bg-brand-50 border-brand-600 text-brand-600 shadow-lg shadow-brand-600/10' 
                  : 'bg-white border-slate-100 text-slate-400 hover:border-slate-200'
              }`}
            >
              {lang === 'en' ? 'EN' : lang === 'ru' ? 'RU' : 'HY'}
            </button>
          ))}
        </div>
      </div>

      <button 
        onClick={onLogout}
        className="w-full mt-10 bg-rose-50 text-rose-600 py-5 rounded-2xl font-bold flex items-center justify-center gap-3 hover:bg-rose-100 transition-all active:scale-[0.98]"
      >
        <LogOut className="w-6 h-6" /> {t.logout}
      </button>
    </motion.div>
  );
}

function ProfileItem({ label, value }: { label: string, value: string }) {
  return (
    <div className="bg-slate-50 p-5 rounded-2xl border border-slate-100">
      <p className="text-[10px] font-bold text-slate-400 uppercase tracking-[0.2em] mb-1">{label}</p>
      <p className="font-bold text-slate-900 break-all">{value}</p>
    </div>
  );
}
