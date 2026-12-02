import React, { useEffect, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { Send } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { CommentItem, Language, UserProfile } from '../types';
import { generateDocId } from '../lib/syncEngine';
import { t } from '../lib/i18n';

interface CommentThreadProps {
  collectionPath: string; // e.g. `tasks/${taskId}/comments` or `leaves/${leaveId}/comments`
  orgId: string;
  currentUser: UserProfile;
  participants: string[];
  lang: Language;
}

export const CommentThread: React.FC<CommentThreadProps> = ({
  collectionPath,
  orgId,
  currentUser,
  participants,
  lang,
}) => {
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const q = query(collection(db, collectionPath), orderBy('createdAt', 'asc'));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CommentItem, 'id'>) }));
        setComments(list);
      },
      (err) => {
        console.warn('Comments listener error:', err.message);
      }
    );
    return () => unsub();
  }, [collectionPath]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    const commentId = generateDocId('cmt');
    const uniqueParticipants = Array.from(new Set([...participants, currentUser.uid])).slice(0, 30);
    try {
      await setDoc(doc(db, collectionPath, commentId), {
        orgId,
        userId: currentUser.uid,
        userName: currentUser.name,
        userRole: currentUser.role,
        participants: uniqueParticipants,
        text: trimmed.slice(0, 1000),
        createdAt: serverTimestamp(),
      });
      setText('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `${collectionPath}/${commentId}`);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="mt-3 pt-3 border-t border-slate-200 dark:border-slate-800">
      <div className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-2">
        {t(lang, 'comments')} ({comments.length})
      </div>
      <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
        {comments.length === 0 ? (
          <p className="text-xs text-slate-400">No messages yet.</p>
        ) : (
          comments.map((c) => (
            <div
              key={c.id}
              className={`rounded-lg px-3 py-2 text-xs ${
                c.userId === currentUser.uid
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-slate-900 dark:text-slate-100 ml-4'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 mr-4'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 mb-0.5">
                <span className="font-semibold text-slate-700 dark:text-slate-200">{c.userName}</span>
                <span>{c.userRole}</span>
              </div>
              <p className="leading-relaxed">{c.text}</p>
            </div>
          ))
        )}
      </div>
      <form onSubmit={(e) => void handleSend(e)} className="mt-2 flex items-center gap-2">
        <input
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Write a message..."
          className="flex-1 min-w-0 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
        <button
          type="submit"
          disabled={sending || !text.trim()}
          className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer shrink-0"
        >
          <Send className="w-3 h-3" />
          <span>{t(lang, 'sendComment')}</span>
        </button>
      </form>
    </div>
  );
};
