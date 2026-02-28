import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { Header } from '@/components/layout/Header';
import { TableCard } from '@/components/lobby/TableCard';
import { CreatePrivateRoomDialog } from '@/components/lobby/CreatePrivateRoomDialog';
import { JoinPrivateRoomDialog } from '@/components/lobby/JoinPrivateRoomDialog';
import { JoinTableDialog } from '@/components/lobby/JoinTableDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import { formatChips, Table } from '@/lib/gameLogic';
import { 
  Search, Filter, Zap, Snowflake, Plus, RefreshCw, Users, Coins, Lock, KeyRound
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';

type RoomFilter = 'all' | 'classic' | 'coldsoul';

interface DbTable {
  id: string;
  name: string;
  room_type: string;
  min_buy_in: number;
  max_buy_in: number;
  small_blind: number;
  big_blind: number;
  max_players: number;
  is_active: boolean;
  is_private: boolean;
  tenant_id: string;
  playerCount?: number;
  sessionStatus?: string;
}

export default function Lobby() {
  const navigate = useNavigate();
  const { user, profile, wallet, signOut, getHighestRole } = useAuth();
  const [tables, setTables] = useState<DbTable[]>([]);
  const [filter, setFilter] = useState<RoomFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [selectedTable, setSelectedTable] = useState<DbTable | null>(null);
  const [joinDialogOpen, setJoinDialogOpen] = useState(false);

  const fetchTables = async () => {
    setIsLoading(true);
    try {
      // Fetch all active tables
      const { data: gameTables, error } = await supabase
        .from('game_tables')
        .select('*')
        .eq('is_active', true)
        .order('created_at', { ascending: false });

      if (error) throw error;

      // Fetch player counts for each table from active sessions
      const tablesWithCounts: DbTable[] = [];
      for (const t of gameTables || []) {
        // Get active session player count
        const { data: sessions } = await supabase
          .from('game_sessions')
          .select('id, status')
          .eq('game_table_id', t.id)
          .in('status', ['waiting', 'playing'])
          .limit(1)
          .maybeSingle();

        let playerCount = 0;
        let sessionStatus = 'waiting';

        if (sessions) {
          const { count } = await supabase
            .from('game_players')
            .select('*', { count: 'exact', head: true })
            .eq('game_session_id', sessions.id);
          playerCount = count || 0;
          sessionStatus = sessions.status;
        }

        tablesWithCounts.push({
          ...t,
          playerCount,
          sessionStatus,
        });
      }

      setTables(tablesWithCounts);
    } catch (err: any) {
      console.error('Error fetching tables:', err);
      toast.error('Failed to load tables');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchTables();
  }, []);

  // Subscribe to realtime table changes
  useEffect(() => {
    const channel = supabase
      .channel('lobby-tables')
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'game_tables',
      }, () => {
        fetchTables();
      })
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'game_players',
      }, () => {
        fetchTables();
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, []);

  // Convert DB table to UI Table format
  const toUiTable = (t: DbTable): Table => ({
    id: t.id,
    name: t.name,
    roomType: t.room_type as 'classic' | 'coldsoul',
    minBuyIn: Number(t.min_buy_in),
    maxBuyIn: Number(t.max_buy_in),
    blinds: { small: Number(t.small_blind), big: Number(t.big_blind) },
    maxPlayers: t.max_players,
    currentPlayers: t.playerCount || 0,
    status: (t.playerCount || 0) >= t.max_players
      ? 'full'
      : t.sessionStatus === 'playing'
        ? 'playing'
        : 'waiting',
  });

  const filteredTables = tables
    .filter(t => !t.is_private)
    .filter(t => {
      const matchesFilter = filter === 'all' || t.room_type === filter;
      const matchesSearch = t.name.toLowerCase().includes(searchQuery.toLowerCase());
      return matchesFilter && matchesSearch;
    });

  const handleJoinTable = (tableId: string) => {
    const table = tables.find(t => t.id === tableId);
    if (table) {
      setSelectedTable(table);
      setJoinDialogOpen(true);
    }
  };

  const totalPlayers = tables.reduce((sum, t) => sum + (t.playerCount || 0), 0);
  const activeTables = tables.filter(t => t.sessionStatus === 'playing').length;

  const headerUser = user ? {
    name: profile?.display_name || user.email?.split('@')[0] || 'Player',
    chips: Number(wallet?.available || 0),
    role: (getHighestRole() || 'player') as 'player' | 'broker' | 'super_admin' | 'master_super_admin',
  } : undefined;

  return (
    <div className="min-h-screen bg-background">
      <Header user={headerUser} onLogout={signOut} />
      
      <main className="container mx-auto px-4 pt-24 pb-12">
        {/* Header */}
        <motion.div className="mb-8" initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }}>
          <h1 className="font-display text-4xl font-bold mb-2">Game Lobby</h1>
          <p className="text-muted-foreground">Choose a table and start playing</p>
        </motion.div>

        {/* Stats bar */}
        <motion.div className="flex flex-wrap gap-4 mb-8" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1 }}>
          <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-card/50 border border-border/50">
            <div className="w-10 h-10 rounded-lg bg-gold/20 flex items-center justify-center">
              <Users className="w-5 h-5 text-gold" />
            </div>
            <div>
              <p className="text-2xl font-bold text-foreground">{totalPlayers}</p>
              <p className="text-xs text-muted-foreground">Online Players</p>
            </div>
          </div>
          <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-card/50 border border-border/50">
            <div className="w-10 h-10 rounded-lg bg-accent/20 flex items-center justify-center">
              <Coins className="w-5 h-5 text-accent" />
            </div>
            <div>
              <p className="text-2xl font-bold text-foreground">{activeTables}</p>
              <p className="text-xs text-muted-foreground">Active Games</p>
            </div>
          </div>
          <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-card/50 border border-border/50">
            <div className="w-10 h-10 rounded-lg bg-velvet/40 flex items-center justify-center">
              <Zap className="w-5 h-5 text-muted-foreground" />
            </div>
            <div>
              <p className="text-2xl font-bold text-foreground">{tables.length}</p>
              <p className="text-xs text-muted-foreground">Total Tables</p>
            </div>
          </div>
        </motion.div>

        {/* Filters and search */}
        <motion.div className="flex flex-col sm:flex-row gap-4 mb-8" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.2 }}>
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input placeholder="Search tables..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="pl-10" />
          </div>

          <div className="flex gap-2">
            <Button variant={filter === 'all' ? 'gold' : 'outline'} size="sm" onClick={() => setFilter('all')} className="gap-2">
              <Filter className="w-4 h-4" /> All
            </Button>
            <Button variant={filter === 'classic' ? 'gold' : 'outline'} size="sm" onClick={() => setFilter('classic')} className="gap-2">
              <Zap className="w-4 h-4" /> Classic
            </Button>
            <Button variant={filter === 'coldsoul' ? 'gold' : 'outline'} size="sm" onClick={() => setFilter('coldsoul')} className="gap-2">
              <Snowflake className="w-4 h-4" /> Cold Soul
            </Button>
          </div>

          <div className="flex gap-2 ml-auto">
            <Button variant="outline" size="icon" onClick={fetchTables} disabled={isLoading}>
              <RefreshCw className={cn("w-4 h-4", isLoading && "animate-spin")} />
            </Button>
            <JoinPrivateRoomDialog>
              <Button variant="outline" className="gap-2">
                <KeyRound className="w-4 h-4" /> Join Room
              </Button>
            </JoinPrivateRoomDialog>
            <CreatePrivateRoomDialog>
              <Button variant="velvet" className="gap-2">
                <Lock className="w-4 h-4" /> Private Room
              </Button>
            </CreatePrivateRoomDialog>
          </div>
        </motion.div>

        {/* Tables grid */}
        {isLoading ? (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-64 rounded-2xl bg-card/50 border border-border/50 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredTables.map((table, index) => (
              <motion.div
                key={table.id}
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.05 * index }}
              >
                <TableCard table={toUiTable(table)} onJoin={handleJoinTable} />
              </motion.div>
            ))}
          </div>
        )}

        {/* Empty state */}
        {!isLoading && filteredTables.length === 0 && (
          <motion.div className="text-center py-20" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-muted/50 flex items-center justify-center">
              <Search className="w-8 h-8 text-muted-foreground" />
            </div>
            <h3 className="font-display text-xl font-semibold mb-2">No tables found</h3>
            <p className="text-muted-foreground mb-6">
              {tables.length === 0 ? 'No tables have been created yet. Ask an admin to create tables.' : 'Try adjusting your filters'}
            </p>
          </motion.div>
        )}
      </main>

      {/* Join table dialog */}
      <JoinTableDialog
        table={selectedTable}
        open={joinDialogOpen}
        onOpenChange={setJoinDialogOpen}
      />
    </div>
  );
}
