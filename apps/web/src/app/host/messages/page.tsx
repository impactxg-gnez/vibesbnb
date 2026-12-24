'use client';

import { useEffect, useState, useCallback, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import { createClient } from '@/lib/supabase/client';
import ChatWindow from '@/components/chat/ChatWindow';
import { ConversationBookingPanel } from '@/components/chat/ConversationBookingPanel';
import toast from 'react-hot-toast';
import { MessageSquare, Calendar, Home, ArrowLeft, Trash2 } from 'lucide-react';
import { hideConversation, hideConversations } from '@/lib/chat/inboxActions';
import Link from 'next/link';
import { getHostScopeUserIdFromAuthOnly } from '@/lib/adminHostImpersonation';

interface Conversation {
  id: string;
  property_id: string;
  host_id: string;
  traveller_id: string;
  booking_id?: string | null;
  last_message: string | null;
  last_message_at: string | null;
  inquiry_check_in?: string | null;
  inquiry_check_out?: string | null;
  inquiry_guests?: number | null;
  host_name?: string | null;
  host_avatar?: string | null;
  traveller_name?: string | null;
  traveller_avatar?: string | null;
  host_unread_count?: number | null;
  traveller_unread_count?: number | null;
  properties?: {
    name?: string;
    location?: string;
    images?: string[];
  } | null;
}

export default function HostMessagesPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const preselectedId = searchParams.get('conversationId');

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConversation, setSelectedConversation] = useState<string | null>(
    null
  );
  const [loadingList, setLoadingList] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkRemoving, setBulkRemoving] = useState(false);
  const initialLoadDone = useRef(false);

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
  }, [loading, user, router]);

  const loadConversations = useCallback(async (showLoading = true) => {
    if (!user) return;
    if (showLoading) setLoadingList(true);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 20000);
    try {
      const supabase = createClient();
      const { data: { session } } = await supabase.auth.getSession();
      const hostScopeId = getHostScopeUserIdFromAuthOnly(user) || user.id;
      const headers: Record<string, string> = {
        Authorization: `Bearer ${session?.access_token || ''}`,
      };
      if (hostScopeId !== user.id) {
        headers['x-impersonate-host-id'] = hostScopeId;
      }

      const response = await fetch('/api/chat/conversations', {
        headers,
        signal: controller.signal,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Failed to load conversations');
      }

      const hostConvs = (data.conversations || []).filter(
        (c: Conversation) => c.host_id === hostScopeId
      );

      setConversations(hostConvs);

      // Auto-select on desktop (or deep link). Phone shows the inbox first so the thread can use the full screen.
      if (!initialLoadDone.current) {
        const desktop =
          typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches;
        if (preselectedId) {
          setSelectedConversation(preselectedId);
        } else if (desktop && hostConvs.length > 0) {
          setSelectedConversation(hostConvs[0].id);
        }
        initialLoadDone.current = true;
      }
    } catch (error: any) {
      console.error('[HostMessagesPage] load error', error);
      if (showLoading) {
        const timedOut = error?.name === 'AbortError';
        toast.error(
          timedOut
            ? 'Timed out loading conversations. Please try again.'
            : error.message || 'Failed to load conversations'
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      if (showLoading) setLoadingList(false);
    }
  }, [user, preselectedId]);

  // Initial load and periodic refresh (no real-time to reduce connections)
  useEffect(() => {
    if (!user) return;

    void loadConversations(true);

    const intervalMs = 120000;
    let interval: ReturnType<typeof setInterval> | null = null;

    const arm = () => {
      if (interval) clearInterval(interval);
      interval = setInterval(() => {
        if (document.visibilityState === 'visible') {
          void loadConversations(false);
        }
      }, intervalMs);
    };

    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void loadConversations(false);
        arm();
      }
    };

    arm();
    document.addEventListener('visibilitychange', onVis);

    return () => {
      if (interval) clearInterval(interval);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [user, loadConversations]);

  const handleMessagesRead = useCallback(() => {
    loadConversations(false);
  }, [loadConversations]);

  const handleHideConversation = async (conversationId: string) => {
    if (!confirm('Remove this conversation from your inbox? The guest will still have it.')) {
      return;
    }
    try {
      const extra: Record<string, string> = {};
      if (user) {
        const hostScopeId = getHostScopeUserIdFromAuthOnly(user) || user.id;
        if (hostScopeId !== user.id) {
          extra['x-impersonate-host-id'] = hostScopeId;
        }
      }
      await hideConversation(conversationId, extra);
      setConversations((prev) => prev.filter((c) => c.id !== conversationId));
      setSelectedIds((prev) => prev.filter((id) => id !== conversationId));
      if (selectedConversation === conversationId) {
        setSelectedConversation(null);
      }
      toast.success('Conversation removed from your inbox');
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Could not remove conversation');
    }
  };

  const hideHeaders = (): Record<string, string> => {
    const extra: Record<string, string> = {};
    if (user) {
      const hostScopeId = getHostScopeUserIdFromAuthOnly(user) || user.id;
      if (hostScopeId !== user.id) {
        extra['x-impersonate-host-id'] = hostScopeId;
      }
    }
    return extra;
  };

  const toggleSelected = (conversationId: string) => {
    setSelectedIds((prev) =>
      prev.includes(conversationId)
        ? prev.filter((id) => id !== conversationId)
        : [...prev, conversationId]
    );
  };

  const allVisibleSelected =
    conversations.length > 0 && selectedIds.length === conversations.length;

  const handleHideSelected = async () => {
    if (selectedIds.length === 0) return;
    const n = selectedIds.length;
    if (
      !confirm(
        n === 1
          ? 'Remove this conversation from your inbox? The guest will still have it.'
          : `Remove ${n} conversations from your inbox? Guests will still have them.`
      )
    ) {
      return;
    }
    setBulkRemoving(true);
    try {
      const { removed, failed } = await hideConversations(selectedIds, hideHeaders());
      const gone = new Set(selectedIds);
      setConversations((prev) => prev.filter((c) => !gone.has(c.id)));
      if (selectedConversation && gone.has(selectedConversation)) {
        setSelectedConversation(null);
      }
      setSelectedIds([]);
      if (failed && removed) {
        toast.error(`Removed ${removed}. ${failed} could not be removed.`);
      } else if (failed) {
        toast.error('Could not remove those conversations');
      } else {
        toast.success(removed === 1 ? 'Conversation removed from your inbox' : `${removed} conversations removed`);
      }
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : 'Could not remove conversations');
    } finally {
      setBulkRemoving(false);
    }
  };

  const selectedConversationObj = conversations.find(
    (conv) => conv.id === selectedConversation
  );

  const getViewerRole = (conversation: Conversation) => {
    if (!user) return 'viewer';
    const hostScopeId = getHostScopeUserIdFromAuthOnly(user) || user.id;
    return conversation.host_id === hostScopeId ? 'host' : 'traveller';
  };

  const getCounterpartName = (conversation: Conversation) => {
    const role = getViewerRole(conversation);
    if (role === 'host') {
      return conversation.traveller_name || 'Guest';
    }
    return conversation.host_name || 'Host';
  };

  const getCounterpartAvatar = (conversation: Conversation) => {
    const role = getViewerRole(conversation);
    if (role === 'host') {
      return (
        conversation.traveller_avatar ||
        `https://api.dicebear.com/7.x/initials/svg?seed=${conversation.traveller_name || 'Guest'}`
      );
    }
    return (
      conversation.host_avatar ||
      `https://api.dicebear.com/7.x/initials/svg?seed=${conversation.host_name || 'Host'}`
    );
  };

  const getUnreadCount = (conversation: Conversation) => {
    const role = getViewerRole(conversation);
    if (role === 'host') {
      return conversation.host_unread_count || 0;
    }
    return conversation.traveller_unread_count || 0;
  };

  if (!user) {
    return null;
  }

  const threadOpen = Boolean(selectedConversation);

  return (
    <div className="bg-gray-950 max-lg:h-full max-lg:min-h-0 lg:min-h-screen lg:py-8">
      <div className="h-full lg:container lg:mx-auto lg:px-4 lg:max-w-7xl flex flex-col">
        <div className={`items-center gap-4 mb-8 ${threadOpen ? 'hidden lg:flex' : 'flex'} max-lg:px-4 max-lg:pt-3 max-lg:mb-3`}>
          <Link 
            href="/host/properties" 
            className="p-2 bg-gray-900 border border-gray-800 rounded-lg text-gray-400 hover:text-white transition"
          >
            <ArrowLeft size={20} />
          </Link>
          <div>
            <h1 className="text-2xl lg:text-4xl font-bold text-white mb-0 lg:mb-1">Host Messages</h1>
            <p className="text-gray-400 hidden sm:block">Communication with your guests</p>
          </div>
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[18rem_minmax(0,1fr)] lg:grid-cols-3 lg:gap-6 max-lg:h-full">
          {/* Conversation List */}
          <div
            className={`${
              threadOpen ? 'hidden md:flex' : 'flex'
            } bg-gray-900 border border-gray-800 max-lg:border-x-0 max-lg:rounded-none rounded-2xl flex-col overflow-hidden shadow-2xl min-h-0 h-full`}
          >
            <div className="p-4 border-b border-gray-800 flex items-center justify-between gap-2">
              <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                <MessageSquare size={18} className="text-emerald-500" />
                Conversations
              </h2>
              {conversations.length > 0 && (
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs text-gray-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={() =>
                        setSelectedIds(allVisibleSelected ? [] : conversations.map((c) => c.id))
                      }
                      className="rounded border-gray-600"
                      aria-label="Select all conversations"
                    />
                    All
                  </label>
                  <button
                    type="button"
                    disabled={selectedIds.length === 0 || bulkRemoving}
                    onClick={() => void handleHideSelected()}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold text-red-300 hover:bg-red-500/10 disabled:opacity-40 disabled:pointer-events-none"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {selectedIds.length > 0 ? `Delete (${selectedIds.length})` : 'Delete'}
                  </button>
                </div>
              )}
            </div>
            
            <div className="flex-1 overflow-y-auto p-3 space-y-2 custom-scrollbar">
              {loadingList ? (
                <div className="space-y-2">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="animate-pulse bg-gray-800/50 rounded-xl p-4">
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 bg-gray-700 rounded-full" />
                        <div className="flex-1 space-y-2">
                          <div className="h-4 bg-gray-700 rounded w-3/4" />
                          <div className="h-3 bg-gray-700 rounded w-1/2" />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : conversations.length === 0 ? (
                <div className="text-center py-12">
                   <MessageSquare size={48} className="mx-auto text-gray-800 mb-4" />
                   <p className="text-gray-500 text-sm">No messages yet.</p>
                   <p className="text-gray-600 text-xs mt-1 px-4">Messages from guests will appear here.</p>
                </div>
              ) : (
                conversations.map((conversation) => {
                  const unreadCount = getUnreadCount(conversation);
                  const isSelected = selectedConversation === conversation.id;
                  
                  return (
                    <div key={conversation.id} className="relative group flex items-start gap-2">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(conversation.id)}
                      onChange={() => toggleSelected(conversation.id)}
                      className="mt-6 shrink-0 rounded border-gray-600"
                      aria-label={`Select ${getCounterpartName(conversation)}`}
                    />
                    <button
                      onClick={() => setSelectedConversation(conversation.id)}
                      className={`flex-1 min-w-0 text-left p-4 pr-12 rounded-xl transition-all duration-200 border ${
                        isSelected
                          ? 'bg-emerald-600/10 border-emerald-500/50 shadow-lg shadow-emerald-900/20'
                          : 'bg-gray-800/50 border-transparent hover:bg-gray-800 hover:border-gray-700'
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div className="relative">
                          <img 
                             src={getCounterpartAvatar(conversation)} 
                             alt={getCounterpartName(conversation)} 
                             className="w-12 h-12 rounded-full object-cover border border-gray-700"
                          />
                          {unreadCount > 0 && (
                            <span className="absolute -top-1 -right-1 bg-emerald-500 text-black text-[10px] font-bold rounded-full w-5 h-5 flex items-center justify-center border-2 border-gray-900">
                              {unreadCount}
                            </span>
                          )}
                        </div>
                        
                        <div className="flex-1 min-w-0">
                          <div className="flex justify-between items-start mb-1">
                            <h3 className={`font-semibold truncate ${isSelected ? 'text-emerald-400' : 'text-white'}`}>
                              {getCounterpartName(conversation)}
                            </h3>
                            <span className="text-[10px] text-gray-500 whitespace-nowrap pt-1">
                               {conversation.last_message_at ? new Date(conversation.last_message_at).toLocaleDateString() : ''}
                            </span>
                          </div>
                          
                          <p className="text-xs text-gray-400 truncate mb-1 flex items-center gap-1">
                            <Home size={10} className="shrink-0" />
                            {conversation.properties?.name || 'Property'}
                          </p>

                          {conversation.inquiry_check_in && conversation.inquiry_check_out && (
                            <p className="text-xs text-emerald-400/90 truncate mb-1 flex items-center gap-1">
                              <Calendar size={10} className="shrink-0" />
                              {String(conversation.inquiry_check_in).slice(0, 10)} →{' '}
                              {String(conversation.inquiry_check_out).slice(0, 10)}
                              {conversation.inquiry_guests ? ` · ${conversation.inquiry_guests} guest${conversation.inquiry_guests === 1 ? '' : 's'}` : ''}
                            </p>
                          )}
                          
                          {conversation.last_message && (
                            <p className="text-xs text-gray-500 line-clamp-1 italic">
                              "{conversation.last_message}"
                            </p>
                          )}
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleHideConversation(conversation.id);
                      }}
                      className="absolute top-3 right-3 p-2 rounded-lg text-gray-500 hover:text-red-400 hover:bg-black/30"
                      aria-label="Remove conversation"
                      title="Remove from inbox"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Chat + booking actions */}
          <div
            className={`${
              threadOpen ? 'flex' : 'hidden md:flex'
            } lg:col-span-2 h-full bg-gray-900 border border-gray-800 max-lg:border-x-0 max-lg:rounded-none rounded-2xl overflow-hidden shadow-2xl flex-col min-h-0`}
          >
            {selectedConversationObj ? (
              <>
                <ConversationBookingPanel
                  bookingId={selectedConversationObj.booking_id}
                  isHost
                  propertyId={selectedConversationObj.property_id}
                  travellerId={selectedConversationObj.traveller_id}
                  onBookingUpdated={() => loadConversations(false)}
                />
                <div className="flex-1 min-h-0">
                  <ChatWindow
                    conversationId={selectedConversationObj.id}
                    title={selectedConversationObj.properties?.name || 'Chat'}
                    counterpartName={getCounterpartName(selectedConversationObj)}
                    counterpartAvatar={getCounterpartAvatar(selectedConversationObj)}
                    inquiryCheckIn={selectedConversationObj.inquiry_check_in}
                    inquiryCheckOut={selectedConversationObj.inquiry_check_out}
                    inquiryGuests={selectedConversationObj.inquiry_guests}
                    onMessagesRead={handleMessagesRead}
                    onBack={() => setSelectedConversation(null)}
                  />
                </div>
              </>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center p-8 bg-gray-900/50">
                <div className="w-20 h-20 bg-gray-800 rounded-full flex items-center justify-center mb-6">
                  <MessageSquare size={32} className="text-gray-600" />
                </div>
                <h3 className="text-xl font-semibold text-white mb-2">Your Inbox</h3>
                <p className="text-gray-500 max-w-xs">
                  Select a guest conversation from the list to start messaging. 
                  Keep all communication on VibesBNB to stay protected.
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
