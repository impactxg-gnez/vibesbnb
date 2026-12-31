'use client';

import { useState, useEffect } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { AdminLayout } from '@/components/admin/AdminLayout';
import { ConversationBookingPanel } from '@/components/chat/ConversationBookingPanel';
import { MessageSquare, Search, User, ChevronLeft } from 'lucide-react';
import toast from 'react-hot-toast';
import { isAdminUser } from '@/lib/auth/isAdmin';
import { getHeadersForAdminFetch } from '@/lib/supabase/adminSession';

interface Message {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

interface Conversation {
  id: string;
  host_id: string;
  traveller_id: string;
  property_id?: string | null;
  booking_id?: string | null;
  host_name?: string | null;
  traveller_name?: string | null;
  host_avatar?: string | null;
  traveller_avatar?: string | null;
  last_message: string | null;
  last_message_at: string | null;
  messages: Message[];
  properties?: {
    name?: string;
    location?: string;
  } | null;
}

function getSenderLabel(
  msg: Message,
  conv: Conversation
): { name: string; role: 'host' | 'traveller' } {
  if (msg.sender_id === conv.host_id) {
    return { name: conv.host_name || 'Host', role: 'host' };
  }
  if (msg.sender_id === conv.traveller_id) {
    return { name: conv.traveller_name || 'Traveller', role: 'traveller' };
  }
  return { name: 'Unknown', role: 'traveller' };
}

export default function MessagesPage() {
  const { user, loading } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const preselectedConversationId = searchParams.get('conversationId');
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedConversation, setSelectedConversation] = useState<Conversation | null>(
    null
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [showThreadOnMobile, setShowThreadOnMobile] = useState(Boolean(preselectedConversationId));

  useEffect(() => {
    if (!loading && !user) {
      router.push('/login');
    }
    if (!loading && user && !isAdminUser(user)) {
      router.push('/');
    }
  }, [user, loading, router]);

  useEffect(() => {
    if (user && isAdminUser(user)) {
      void loadConversations(preselectedConversationId);
    }
  }, [user?.id]);

  const loadConversations = async (conversationId?: string | null) => {
    setLoadingConversations(true);
    try {
      const headers = await getHeadersForAdminFetch();
      if (!headers.Authorization) {
        throw new Error('No valid session — please sign in again.');
      }

      const qs = conversationId
        ? `?conversationId=${encodeURIComponent(conversationId)}`
        : '';
      const response = await fetch(`/api/admin/conversations${qs}`, {
        headers: { ...headers },
      });
      const data = await response.json();

      if (!response.ok) {
        console.error('[Admin Messages] API error:', data);
        throw new Error(data.error || 'Failed to load conversations');
      }

      const list: Conversation[] = data.conversations || [];
      setConversations(list);
      setSelectedConversation((prev) => {
        const preferred = conversationId || preselectedConversationId || prev?.id;
        if (preferred) {
          const match = list.find((c) => c.id === preferred);
          if (match) return match;
        }
        return list[0] ?? null;
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Failed to load conversations';
      console.error('[Admin Messages] Failed to load conversations', error);
      toast.error(message);
    } finally {
      setLoadingConversations(false);
    }
  };

  const selectConversation = (conv: Conversation) => {
    setSelectedConversation(conv);
    setShowThreadOnMobile(true);
    if (!conv.messages?.length) {
      void loadConversations(conv.id);
    }
  };

  const filteredConversations = conversations.filter((conv) => {
    const hostName = conv.host_name?.toLowerCase() || '';
    const travellerName = conv.traveller_name?.toLowerCase() || '';
    const lastMessage = conv.last_message?.toLowerCase() || '';
    const propertyName = conv.properties?.name?.toLowerCase() || '';
    const query = searchQuery.toLowerCase();
    return (
      hostName.includes(query) ||
      travellerName.includes(query) ||
      lastMessage.includes(query) ||
      propertyName.includes(query)
    );
  });

  if (loading) {
    return (
      <AdminLayout>
        <div className="flex items-center justify-center h-64">
          <div className="text-gray-600">Loading...</div>
        </div>
      </AdminLayout>
    );
  }

  if (!user || !isAdminUser(user)) {
    return null;
  }

  return (
    <AdminLayout>
      <div className="flex flex-col md:flex-row h-[calc(100dvh-13rem)] short:h-[calc(100dvh-9.5rem)] squat:h-[calc(100dvh-10.5rem)] md:h-[calc(100dvh-12rem)] min-h-[260px]">
        <div
          className={`${
            showThreadOnMobile ? 'hidden md:flex' : 'flex'
          } w-full md:w-1/3 md:min-w-[240px] border border-gray-200 md:border-r md:border-t-0 md:border-b-0 md:border-l-0 bg-white rounded-lg md:rounded-none md:rounded-l-lg shadow-sm flex-col min-h-0 flex-1 md:flex-none`}
        >
          <div className="p-3 sm:p-4 short:p-2.5 border-b border-gray-200 shrink-0">
            <h1 className="text-lg sm:text-xl font-bold text-gray-900 mb-3 short:mb-2">Messages</h1>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-4 h-4 sm:w-5 sm:h-5" />
              <input
                type="text"
                placeholder="Search conversations..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 sm:pl-10 pr-4 py-2 w-full border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-forest-500 focus:border-transparent"
              />
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
            {loadingConversations ? (
              <div className="p-4 text-gray-500 text-sm">Loading conversations...</div>
            ) : filteredConversations.length === 0 ? (
              <div className="p-4 text-gray-500 text-sm">
                {conversations.length === 0
                  ? 'No host–traveller conversations yet.'
                  : 'No conversations match your search.'}
              </div>
            ) : (
              filteredConversations.map((conv) => (
                <button
                  key={conv.id}
                  onClick={() => selectConversation(conv)}
                  className={`w-full p-3 sm:p-4 text-left border-b border-gray-200 hover:bg-gray-50 transition ${
                    selectedConversation?.id === conv.id ? 'bg-forest-50' : ''
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <User className="w-5 h-5 text-gray-400 shrink-0" />
                    <span className="font-semibold text-gray-900 truncate">
                      {conv.traveller_name || 'Traveller'} ↔ {conv.host_name || 'Host'}
                    </span>
                  </div>
                  {conv.properties?.name && (
                    <p className="text-xs text-forest-600 mb-1 truncate">{conv.properties.name}</p>
                  )}
                  <p className="text-sm text-gray-500 truncate">
                    {conv.last_message || 'No messages yet'}
                  </p>
                  {conv.last_message_at && (
                    <p className="text-xs text-gray-400 mt-1">
                      {new Date(conv.last_message_at).toLocaleString()}
                    </p>
                  )}
                </button>
              ))
            )}
          </div>
        </div>

        <div
          className={`${
            showThreadOnMobile ? 'flex' : 'hidden md:flex'
          } flex-1 flex-col bg-white rounded-lg md:rounded-none md:rounded-r-lg shadow-sm min-w-0 min-h-0`}
        >
          {selectedConversation ? (
            <>
              <div className="p-3 sm:p-4 short:p-2.5 border-b border-gray-200 shrink-0">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowThreadOnMobile(false)}
                    className="md:hidden inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 hover:bg-gray-100 shrink-0"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span>Chats</span>
                  </button>
                  <h2 className="font-semibold text-gray-900 truncate">
                    {selectedConversation.traveller_name || 'Traveller'} ↔{' '}
                    {selectedConversation.host_name || 'Host'}
                  </h2>
                </div>
                {selectedConversation.properties?.name && (
                  <p className="text-sm text-gray-500 mt-1 truncate">
                    {selectedConversation.properties.name}
                    {selectedConversation.properties.location
                      ? ` · ${selectedConversation.properties.location}`
                      : ''}
                  </p>
                )}
              </div>
              <ConversationBookingPanel
                bookingId={selectedConversation.booking_id}
                propertyId={selectedConversation.property_id}
                travellerId={selectedConversation.traveller_id}
                isHost={false}
                isAdmin
                theme="light"
                onBookingUpdated={() => void loadConversations(selectedConversation.id)}
              />
              <div className="flex-1 overflow-y-auto p-4 space-y-4 min-h-0">
                {selectedConversation.messages.length === 0 ? (
                  <p className="text-gray-500">No messages in this conversation yet.</p>
                ) : (
                  selectedConversation.messages.map((msg) => {
                    const sender = getSenderLabel(msg, selectedConversation);
                    const isHost = sender.role === 'host';
                    return (
                      <div
                        key={msg.id}
                        className={`flex ${isHost ? 'justify-end' : 'justify-start'}`}
                      >
                        <div
                          className={`max-w-xs lg:max-w-md px-4 py-2 rounded-lg ${
                            isHost
                              ? 'bg-forest-100 text-forest-900'
                              : 'bg-gray-100 text-gray-900'
                          }`}
                        >
                          <p className="text-xs font-medium mb-1 opacity-75">
                            {sender.name} ({isHost ? 'Host' : 'Traveller'})
                          </p>
                          <p className="text-sm whitespace-pre-wrap">{msg.body}</p>
                          <p className="text-xs opacity-60 mt-1">
                            {new Date(msg.created_at).toLocaleString()}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <div className="text-center">
                <MessageSquare className="w-16 h-16 text-gray-400 mx-auto mb-4" />
                <p className="text-gray-500">
                  {loadingConversations
                    ? 'Loading conversations...'
                    : 'Select a conversation to view messages'}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </AdminLayout>
  );
}
