import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FilePlus,
  FileText,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  Plus,
  ShieldCheck,
  Sparkles,
  StickyNote,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
import {
  AppUser,
  createUserFile,
  createUserFolder,
  createUserNote,
  createUserTeamMember,
  deleteUserFile,
  deleteUserFolder,
  deleteUserNote,
  deleteUserTeamMember,
  ensureUserWorkspaceProfile,
  subscribeToUserFiles,
  subscribeToUserFolders,
  subscribeToUserNotes,
  subscribeToUserTeamMembers,
  WorkspaceFile,
  WorkspaceFolder,
  WorkspaceNote,
  WorkspaceTeamMember,
  WorkspaceUserProfile,
} from '../lib/firebase.ts';

interface VaultFlowWorkspaceProps {
  currentUser: AppUser;
}

type ActiveModalType = 'folder' | 'file' | 'note' | 'member' | null;

export const VaultFlowWorkspace: React.FC<VaultFlowWorkspaceProps> = ({ currentUser }) => {
  // User profile state (users/{uid})
  const [userProfile, setUserProfile] = useState<WorkspaceUserProfile | null>(null);

  // 1) My Files state (folders + files)
  const [folders, setFolders] = useState<WorkspaceFolder[]>([]);
  const [files, setFiles] = useState<WorkspaceFile[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [foldersLoading, setFoldersLoading] = useState<boolean>(true);
  const [filesLoading, setFilesLoading] = useState<boolean>(true);

  // 2) My Notes state
  const [notes, setNotes] = useState<WorkspaceNote[]>([]);
  const [notesLoading, setNotesLoading] = useState<boolean>(true);

  // 3) Team Members state
  const [teamMembers, setTeamMembers] = useState<WorkspaceTeamMember[]>([]);
  const [membersLoading, setMembersLoading] = useState<boolean>(true);

  // Active in-app modal state (NO browser prompts)
  const [activeModal, setActiveModal] = useState<ActiveModalType>(null);
  const [modalLoading, setModalLoading] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Form states for the 4 modals
  const [folderNameInput, setFolderNameInput] = useState<string>('');
  const [fileNameInput, setFileNameInput] = useState<string>('');
  const [fileFolderIdInput, setFileFolderIdInput] = useState<string>('');
  const [fileSizeInput, setFileSizeInput] = useState<string>('1.4 MB');
  const [noteTitleInput, setNoteTitleInput] = useState<string>('');
  const [noteContentInput, setNoteContentInput] = useState<string>('');
  const [memberNameInput, setMemberNameInput] = useState<string>('');
  const [memberRoleInput, setMemberRoleInput] = useState<string>('');

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  // Subscribe to user profile and all 4 Firestore subcollections under users/{uid}
  useEffect(() => {
    if (!currentUser?.uid) return;
    let isMounted = true;

    setFoldersLoading(true);
    setFilesLoading(true);
    setNotesLoading(true);
    setMembersLoading(true);

    ensureUserWorkspaceProfile(currentUser)
      .then((profile) => {
        if (isMounted) setUserProfile(profile);
      })
      .catch(() => {});

    const unsubFolders = subscribeToUserFolders(
      currentUser.uid,
      currentUser.isGuest,
      (data) => {
        if (!isMounted) return;
        setFolders(data);
        setFoldersLoading(false);
      },
      () => {
        if (isMounted) setFoldersLoading(false);
      }
    );

    const unsubFiles = subscribeToUserFiles(
      currentUser.uid,
      currentUser.isGuest,
      (data) => {
        if (!isMounted) return;
        setFiles(data);
        setFilesLoading(false);
      },
      () => {
        if (isMounted) setFilesLoading(false);
      }
    );

    const unsubNotes = subscribeToUserNotes(
      currentUser.uid,
      currentUser.isGuest,
      (data) => {
        if (!isMounted) return;
        setNotes(data);
        setNotesLoading(false);
      },
      () => {
        if (isMounted) setNotesLoading(false);
      }
    );

    const unsubMembers = subscribeToUserTeamMembers(
      currentUser.uid,
      currentUser.isGuest,
      (data) => {
        if (!isMounted) return;
        setTeamMembers(data);
        setMembersLoading(false);
      },
      () => {
        if (isMounted) setMembersLoading(false);
      }
    );

    return () => {
      isMounted = false;
      unsubFolders();
      unsubFiles();
      unsubNotes();
      unsubMembers();
    };
  }, [currentUser.uid, currentUser.isGuest]);

  const folderMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) {
      map.set(f.id, f.name);
    }
    return map;
  }, [folders]);

  const filteredFiles = useMemo(() => {
    if (selectedFolderId === 'all') return files;
    return files.filter((file) => file.folderId === selectedFolderId);
  }, [files, selectedFolderId]);

  const openModal = (type: ActiveModalType) => {
    setModalError(null);
    setModalLoading(false);
    if (type === 'folder') {
      setFolderNameInput('');
    } else if (type === 'file') {
      setFileNameInput('');
      setFileFolderIdInput(selectedFolderId !== 'all' ? selectedFolderId : '');
      setFileSizeInput('1.4 MB');
    } else if (type === 'note') {
      setNoteTitleInput('');
      setNoteContentInput('');
    } else if (type === 'member') {
      setMemberNameInput('');
      setMemberRoleInput('');
    }
    setActiveModal(type);
  };

  const closeModal = () => {
    if (modalLoading) return;
    setActiveModal(null);
    setModalError(null);
  };

  // Modal Submit Handlers
  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = folderNameInput.trim();
    if (!cleanName) {
      setModalError('Please enter a folder name.');
      return;
    }
    if (cleanName.length > 120) {
      setModalError('Folder name must be 120 characters or fewer.');
      return;
    }

    setModalLoading(true);
    setModalError(null);
    try {
      const created = await createUserFolder(currentUser.uid, cleanName, currentUser.isGuest);
      setFolders((prev) => [created, ...prev.filter((f) => f.id !== created.id)]);
      setActiveModal(null);
      showToast(`Folder "${created.name}" created.`);
    } catch (err: any) {
      setModalError(err?.message || 'Unable to create folder. Please try again.');
    } finally {
      setModalLoading(false);
    }
  };

  const handleCreateFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = fileNameInput.trim();
    const cleanSize = fileSizeInput.trim();
    if (!cleanName) {
      setModalError('Please enter a file name.');
      return;
    }
    if (!cleanSize) {
      setModalError('Please enter a file size (e.g., 2.4 MB).');
      return;
    }

    setModalLoading(true);
    setModalError(null);
    try {
      const created = await createUserFile(
        currentUser.uid,
        {
          name: cleanName,
          folderId: fileFolderIdInput || undefined,
          size: cleanSize,
        },
        currentUser.isGuest
      );
      setFiles((prev) => [created, ...prev.filter((f) => f.id !== created.id)]);
      setActiveModal(null);
      showToast(`File "${created.name}" added.`);
    } catch (err: any) {
      setModalError(err?.message || 'Unable to add file. Please try again.');
    } finally {
      setModalLoading(false);
    }
  };

  const handleCreateNote = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = noteTitleInput.trim();
    const cleanContent = noteContentInput.trim();
    if (!cleanTitle) {
      setModalError('Please enter a note title.');
      return;
    }

    setModalLoading(true);
    setModalError(null);
    try {
      const created = await createUserNote(
        currentUser.uid,
        {
          title: cleanTitle,
          content: cleanContent || undefined,
        },
        currentUser.isGuest
      );
      setNotes((prev) => [created, ...prev.filter((n) => n.id !== created.id)]);
      setActiveModal(null);
      showToast(`Note "${created.title}" saved.`);
    } catch (err: any) {
      setModalError(err?.message || 'Unable to save note. Please try again.');
    } finally {
      setModalLoading(false);
    }
  };

  const handleCreateMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = memberNameInput.trim();
    const cleanRole = memberRoleInput.trim();
    if (!cleanName) {
      setModalError('Please enter the team member name.');
      return;
    }

    setModalLoading(true);
    setModalError(null);
    try {
      const created = await createUserTeamMember(
        currentUser.uid,
        {
          name: cleanName,
          role: cleanRole || undefined,
        },
        currentUser.isGuest
      );
      setTeamMembers((prev) => [created, ...prev.filter((m) => m.id !== created.id)]);
      setActiveModal(null);
      showToast(`${created.name} added to Team Members.`);
    } catch (err: any) {
      setModalError(err?.message || 'Unable to add team member. Please try again.');
    } finally {
      setModalLoading(false);
    }
  };

  // Delete Handlers
  const handleDeleteFolder = async (folderId: string, folderName: string) => {
    setFolders((prev) => prev.filter((f) => f.id !== folderId));
    if (selectedFolderId === folderId) {
      setSelectedFolderId('all');
    }
    try {
      await deleteUserFolder(currentUser.uid, folderId, currentUser.isGuest);
      showToast(`Folder "${folderName}" removed.`);
    } catch {
      // ignore
    }
  };

  const handleDeleteFile = async (fileId: string, fileName: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== fileId));
    try {
      await deleteUserFile(currentUser.uid, fileId, currentUser.isGuest);
      showToast(`File "${fileName}" removed.`);
    } catch {
      // ignore
    }
  };

  const handleDeleteNote = async (noteId: string, noteTitle: string) => {
    setNotes((prev) => prev.filter((n) => n.id !== noteId));
    try {
      await deleteUserNote(currentUser.uid, noteId, currentUser.isGuest);
      showToast(`Note "${noteTitle}" deleted.`);
    } catch {
      // ignore
    }
  };

  const handleDeleteMember = async (memberId: string, memberName: string) => {
    setTeamMembers((prev) => prev.filter((m) => m.id !== memberId));
    try {
      await deleteUserTeamMember(currentUser.uid, memberId, currentUser.isGuest);
      showToast(`${memberName} removed from team.`);
    } catch {
      // ignore
    }
  };

  const formatDate = (iso: string) => {
    try {
      const d = new Date(iso);
      if (isNaN(d.getTime())) return 'Just now';
      return d.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    } catch {
      return 'Just now';
    }
  };

  return (
    <section className="space-y-8">
      {/* Top Workspace Header & Live Summary Counters */}
      <div className="rounded-3xl border border-slate-800/90 bg-gradient-to-br from-slate-900/95 via-slate-900/80 to-slate-950 p-6 sm:p-8 shadow-2xl">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-400">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span className="font-mono text-[11px] uppercase tracking-wider">
                VaultFlow Cloud Workspace · {userProfile?.plan || currentUser.plan || 'Pro Plan'}
              </span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-100">
              Welcome back, {userProfile?.displayName || currentUser.displayName}
            </h2>
            <p className="text-xs sm:text-sm text-slate-400">
              Your private workspace data is synced to Firestore under{' '}
              <span className="font-mono text-slate-300">{userProfile?.email || currentUser.email}</span>.
            </p>
          </div>

          {/* Live Metric Pills / KPI Counters */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 px-4 py-3">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Folders</span>
                <Folder className="h-4 w-4 text-amber-400" />
              </div>
              <div className="mt-1 text-2xl font-bold font-mono text-slate-100">
                {folders.length}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 px-4 py-3">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Files</span>
                <FileText className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-1 text-2xl font-bold font-mono text-slate-100">
                {files.length}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 px-4 py-3">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Notes</span>
                <StickyNote className="h-4 w-4 text-indigo-400" />
              </div>
              <div className="mt-1 text-2xl font-bold font-mono text-slate-100">
                {notes.length}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-950/70 px-4 py-3">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Team</span>
                <Users className="h-4 w-4 text-cyan-400" />
              </div>
              <div className="mt-1 text-2xl font-bold font-mono text-slate-100">
                {teamMembers.length}
              </div>
            </div>
          </div>
        </div>

        {/* Toast Feedback Notification */}
        {toastMessage && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-300 animate-in fade-in duration-150">
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}
      </div>

      {/* ========================================================================= */}
      {/* 3 WORKSPACE SECTIONS: 1) MY FILES  2) MY NOTES  3) TEAM MEMBERS           */}
      {/* ========================================================================= */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* ----------------------------------------------------------------------- */}
        {/* SECTION 1: MY FILES (5 Columns on Desktop)                              */}
        {/* ----------------------------------------------------------------------- */}
        <div className="lg:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 flex flex-col justify-between space-y-5 shadow-xl">
          <div className="space-y-5">
            {/* Section Header + "New Folder" and "Add File" Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                  <HardDrive className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-100">My Files</h3>
                    <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-mono font-bold text-emerald-300">
                      {folders.length} folders · {files.length} files
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">
                    Organize folders and file metadata in Firestore
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openModal('folder')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/90 hover:bg-slate-750 hover:border-slate-600 px-3 py-2 text-xs font-semibold text-slate-200 transition-all cursor-pointer"
                >
                  <FolderPlus className="h-3.5 w-3.5 text-amber-400" />
                  <span>New Folder</span>
                </button>
                <button
                  type="button"
                  onClick={() => openModal('file')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-3.5 py-2 text-xs font-bold text-slate-950 transition-all shadow-sm shadow-emerald-500/20 cursor-pointer"
                >
                  <FilePlus className="h-3.5 w-3.5" />
                  <span>Add File</span>
                </button>
              </div>
            </div>

            {/* Loading State */}
            {(foldersLoading || filesLoading) ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
                <span>Loading your folders and files...</span>
              </div>
            ) : folders.length === 0 && files.length === 0 ? (
              /* Empty State */
              <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-950/50 p-8 text-center space-y-3">
                <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 border border-slate-800 text-slate-400">
                  <Folder className="h-5 w-5 text-amber-400" />
                </div>
                <div className="space-y-1">
                  <h4 className="text-sm font-semibold text-slate-200">No folders or files yet</h4>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto">
                    Create a folder or add file metadata to start organizing your cloud workspace.
                  </p>
                </div>
                <div className="pt-2 flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => openModal('folder')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-750 cursor-pointer"
                  >
                    <FolderPlus className="h-3.5 w-3.5 text-amber-400" />
                    <span>New Folder</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openModal('file')}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/20 border border-emerald-500/40 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/30 cursor-pointer"
                  >
                    <FilePlus className="h-3.5 w-3.5" />
                    <span>Add File</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Folders List */}
                {folders.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
                      <span>Folders ({folders.length})</span>
                      {selectedFolderId !== 'all' && (
                        <button
                          type="button"
                          onClick={() => setSelectedFolderId('all')}
                          className="text-emerald-400 hover:underline cursor-pointer"
                        >
                          Show All Files
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {folders.map((folder) => {
                        const isSelected = selectedFolderId === folder.id;
                        const countInFolder = files.filter((f) => f.folderId === folder.id).length;
                        return (
                          <div
                            key={folder.id}
                            onClick={() =>
                              setSelectedFolderId((prev) => (prev === folder.id ? 'all' : folder.id))
                            }
                            className={`group flex items-center justify-between rounded-xl border p-2.5 text-xs transition-all cursor-pointer ${
                              isSelected
                                ? 'border-amber-500/60 bg-amber-500/10 text-amber-200'
                                : 'border-slate-800 bg-slate-950/60 hover:border-slate-700 text-slate-200'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Folder className="h-4 w-4 text-amber-400 shrink-0" />
                              <div className="truncate">
                                <div className="font-semibold truncate">{folder.name}</div>
                                <div className="text-[10px] text-slate-400">
                                  {countInFolder} {countInFolder === 1 ? 'file' : 'files'}
                                </div>
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeleteFolder(folder.id, folder.name);
                              }}
                              className="opacity-70 group-hover:opacity-100 rounded-lg p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                              title="Delete folder"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Files List */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-400">
                    <span>
                      {selectedFolderId === 'all'
                        ? `Files (${files.length})`
                        : `Files in ${folderMap.get(selectedFolderId) || 'Folder'} (${filteredFiles.length})`}
                    </span>
                  </div>

                  {filteredFiles.length === 0 ? (
                    <div className="rounded-xl border border-slate-800/80 bg-slate-950/40 p-4 text-center text-xs text-slate-400">
                      No files in this view yet. Click <span className="text-emerald-400 font-semibold">Add File</span> above.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {filteredFiles.map((file) => {
                        const folderName = file.folderId ? folderMap.get(file.folderId) : null;
                        return (
                          <div
                            key={file.id}
                            className="group flex items-center justify-between rounded-xl border border-slate-800/90 bg-slate-950/70 p-3 hover:border-emerald-500/40 transition-all"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                                <FileText className="h-4 w-4" />
                              </div>
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-slate-100 truncate">
                                  {file.name}
                                </div>
                                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                                  <span className="font-mono text-emerald-400">{file.size}</span>
                                  {folderName && (
                                    <>
                                      <span>·</span>
                                      <span className="inline-flex items-center gap-1 rounded bg-amber-500/10 border border-amber-500/30 px-1.5 py-0.2 text-[10px] text-amber-300">
                                        <Folder className="h-2.5 w-2.5" />
                                        {folderName}
                                      </span>
                                    </>
                                  )}
                                  <span>·</span>
                                  <span>{formatDate(file.createdAt)}</span>
                                </div>
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleDeleteFile(file.id, file.name)}
                              className="rounded-lg p-1.5 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                              title="Delete file"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ----------------------------------------------------------------------- */}
        {/* SECTION 2: MY NOTES (4 Columns on Desktop)                              */}
        {/* ----------------------------------------------------------------------- */}
        <div className="lg:col-span-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 flex flex-col justify-between space-y-5 shadow-xl">
          <div className="space-y-5">
            {/* Section Header + "New Note" Button */}
            <div className="flex items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-400">
                  <StickyNote className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-100">My Notes</h3>
                    <span className="rounded-full bg-indigo-500/15 border border-indigo-500/30 px-2 py-0.5 text-[10px] font-mono font-bold text-indigo-300">
                      {notes.length}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">Research notes & analysis memos</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => openModal('note')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-bold text-white transition-all shadow-sm shadow-indigo-500/20 cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>New Note</span>
              </button>
            </div>

            {/* Loading State */}
            {notesLoading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
                <span>Loading your notes...</span>
              </div>
            ) : notes.length === 0 ? (
              /* Empty State */
              <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-950/50 p-8 text-center space-y-3">
                <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 border border-slate-800 text-indigo-400">
                  <StickyNote className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <h4 className="text-sm font-semibold text-slate-200">No notes created yet</h4>
                  <p className="text-xs text-slate-400 max-w-xs mx-auto">
                    Capture product sentiment takeaways, action items, or meeting notes.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openModal('note')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/20 border border-indigo-500/40 px-3 py-1.5 text-xs font-semibold text-indigo-300 hover:bg-indigo-500/30 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Note</span>
                </button>
              </div>
            ) : (
              /* Notes Cards List */
              <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                {notes.map((note) => (
                  <div
                    key={note.id}
                    className="group rounded-xl border border-slate-800/90 bg-slate-950/75 p-4 space-y-2 hover:border-indigo-500/40 transition-all shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h4 className="text-xs sm:text-sm font-bold text-slate-100 leading-snug">
                        {note.title}
                      </h4>
                      <button
                        type="button"
                        onClick={() => handleDeleteNote(note.id, note.title)}
                        className="rounded-lg p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors shrink-0 cursor-pointer"
                        title="Delete note"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {note.content ? (
                      <p className="text-xs text-slate-300 leading-relaxed whitespace-pre-wrap line-clamp-3">
                        {note.content}
                      </p>
                    ) : (
                      <p className="text-xs italic text-slate-500">No additional content</p>
                    )}
                    <div className="flex items-center gap-1.5 pt-1 text-[10px] font-mono text-slate-500">
                      <Clock className="h-3 w-3" />
                      <span>{formatDate(note.createdAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ----------------------------------------------------------------------- */}
        {/* SECTION 3: TEAM MEMBERS (3 Columns on Desktop)                          */}
        {/* ----------------------------------------------------------------------- */}
        <div className="lg:col-span-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 flex flex-col justify-between space-y-5 shadow-xl">
          <div className="space-y-5">
            {/* Section Header + "Add Member" Button */}
            <div className="flex items-center justify-between gap-2 border-b border-slate-800/80 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400">
                  <Users className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-slate-100">Team Members</h3>
                    <span className="rounded-full bg-cyan-500/15 border border-cyan-500/30 px-2 py-0.5 text-[10px] font-mono font-bold text-cyan-300">
                      {teamMembers.length}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">Collaborators & roles</p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => openModal('member')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 px-3 py-2 text-xs font-bold text-slate-950 transition-all shadow-sm shadow-cyan-500/20 cursor-pointer shrink-0"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>Add Member</span>
              </button>
            </div>

            {/* Loading State */}
            {membersLoading ? (
              <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin text-cyan-400" />
                <span>Loading team members...</span>
              </div>
            ) : teamMembers.length === 0 ? (
              /* Empty State */
              <div className="rounded-2xl border border-dashed border-slate-800 bg-slate-950/50 p-8 text-center space-y-3">
                <div className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-xl bg-slate-900 border border-slate-800 text-cyan-400">
                  <Users className="h-5 w-5" />
                </div>
                <div className="space-y-1">
                  <h4 className="text-sm font-semibold text-slate-200">No team members yet</h4>
                  <p className="text-xs text-slate-400">
                    Add team members and assign roles for your workspace.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openModal('member')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/30 cursor-pointer"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Add Member</span>
                </button>
              </div>
            ) : (
              /* Team Members List */
              <div className="space-y-2.5 max-h-96 overflow-y-auto pr-1">
                {teamMembers.map((member) => {
                  const initials = member.name
                    .split(' ')
                    .map((part) => part[0])
                    .join('')
                    .toUpperCase()
                    .slice(0, 2);
                  return (
                    <div
                      key={member.id}
                      className="group flex items-center justify-between rounded-xl border border-slate-800/90 bg-slate-950/75 p-3 hover:border-cyan-500/40 transition-all"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-cyan-500/20 to-indigo-500/20 border border-cyan-500/30 text-xs font-bold text-cyan-300">
                          {initials || 'TM'}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-100 truncate">
                            {member.name}
                          </div>
                          <div className="flex items-center gap-2 mt-0.5">
                            {member.role ? (
                              <span className="inline-flex items-center rounded-md bg-cyan-500/10 border border-cyan-500/30 px-2 py-0.5 text-[10px] font-semibold text-cyan-300 truncate">
                                {member.role}
                              </span>
                            ) : (
                              <span className="text-[11px] text-slate-500">Member</span>
                            )}
                            <span className="text-[10px] text-slate-500 font-mono">
                              {formatDate(member.createdAt)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleDeleteMember(member.id, member.name)}
                        className="rounded-lg p-1.5 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                        title="Remove team member"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ========================================================================= */}
      {/* IN-APP MODALS (NO BROWSER PROMPTS)                                        */}
      {/* ========================================================================= */}
      {activeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="relative w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400">
                  {activeModal === 'folder' && <FolderPlus className="h-4 w-4 text-amber-400" />}
                  {activeModal === 'file' && <FilePlus className="h-4 w-4 text-emerald-400" />}
                  {activeModal === 'note' && <StickyNote className="h-4 w-4 text-indigo-400" />}
                  {activeModal === 'member' && <UserPlus className="h-4 w-4 text-cyan-400" />}
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-100">
                    {activeModal === 'folder' && 'Create New Folder'}
                    {activeModal === 'file' && 'Add File Metadata'}
                    {activeModal === 'note' && 'Create New Note'}
                    {activeModal === 'member' && 'Add Team Member'}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {activeModal === 'folder' && 'Save a new folder to your Firestore workspace'}
                    {activeModal === 'file' && 'Record file name, optional folder, and size'}
                    {activeModal === 'note' && 'Save a note card to your personal Firestore collection'}
                    {activeModal === 'member' && 'Add a collaborator and role to your team list'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeModal}
                disabled={modalLoading}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200 transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Validation Error Banner */}
            {modalError && (
              <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                <AlertCircle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{modalError}</span>
              </div>
            )}

            {/* 1. NEW FOLDER FORM */}
            {activeModal === 'folder' && (
              <form onSubmit={handleCreateFolder} className="mt-5 space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-200">
                    Folder Name <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    autoFocus
                    maxLength={120}
                    placeholder="e.g., Q4 Product Reviews"
                    value={folderNameInput}
                    onChange={(e) => setFolderNameInput(e.target.value)}
                    disabled={modalLoading}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={modalLoading}
                    className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-750 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={modalLoading}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 px-4 py-2 text-xs font-bold text-slate-950 transition-all cursor-pointer disabled:opacity-50"
                  >
                    {modalLoading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Creating...</span>
                      </>
                    ) : (
                      <span>Create</span>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* 2. ADD FILE FORM */}
            {activeModal === 'file' && (
              <form onSubmit={handleCreateFile} className="mt-5 space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-200">
                    File Name <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    autoFocus
                    maxLength={180}
                    placeholder="e.g., customer-sentiment-audit.pdf"
                    value={fileNameInput}
                    onChange={(e) => setFileNameInput(e.target.value)}
                    disabled={modalLoading}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-200">
                    Folder <span className="text-slate-500 font-normal">(Optional)</span>
                  </label>
                  <select
                    value={fileFolderIdInput}
                    onChange={(e) => setFileFolderIdInput(e.target.value)}
                    disabled={modalLoading}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
                  >
                    <option value="">No folder (Root)</option>
                    {folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-200">
                    File Size <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    maxLength={64}
                    placeholder="e.g., 2.4 MB"
                    value={fileSizeInput}
                    onChange={(e) => setFileSizeInput(e.target.value)}
                    disabled={modalLoading}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {['320 KB', '1.4 MB', '4.8 MB', '12.5 MB'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setFileSizeInput(preset)}
                        className={`rounded-lg border px-2 py-0.5 text-[10px] font-mono transition-colors cursor-pointer ${
                          fileSizeInput === preset
                            ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300'
                            : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={modalLoading}
                    className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-750 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={modalLoading}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-4 py-2 text-xs font-bold text-slate-950 transition-all cursor-pointer disabled:opacity-50"
                  >
                    {modalLoading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <span>Create</span>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* 3. NEW NOTE FORM */}
            {activeModal === 'note' && (
              <form onSubmit={handleCreateNote} className="mt-5 space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-200">
                    Note Title <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    autoFocus
                    maxLength={160}
                    placeholder="e.g., Key Findings from Amazon Headphones Reviews"
                    value={noteTitleInput}
                    onChange={(e) => setNoteTitleInput(e.target.value)}
                    disabled={modalLoading}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-200">
                    Content <span className="text-slate-500 font-normal">(Optional)</span>
                  </label>
                  <textarea
                    rows={4}
                    maxLength={4000}
                    placeholder="Write your note details or observations..."
                    value={noteContentInput}
                    onChange={(e) => setNoteContentInput(e.target.value)}
                    disabled={modalLoading}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none resize-none"
                  />
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={modalLoading}
                    className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-750 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={modalLoading}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-bold text-white transition-all cursor-pointer disabled:opacity-50"
                  >
                    {modalLoading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Saving...</span>
                      </>
                    ) : (
                      <span>Create</span>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* 4. ADD TEAM MEMBER FORM */}
            {activeModal === 'member' && (
              <form onSubmit={handleCreateMember} className="mt-5 space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-200">
                    Member Name <span className="text-rose-400">*</span>
                  </label>
                  <input
                    type="text"
                    autoFocus
                    maxLength={120}
                    placeholder="e.g., Priya Sharma"
                    value={memberNameInput}
                    onChange={(e) => setMemberNameInput(e.target.value)}
                    disabled={modalLoading}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-200">
                    Role <span className="text-slate-500 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    maxLength={100}
                    placeholder="e.g., Lead NLP Analyst"
                    value={memberRoleInput}
                    onChange={(e) => setMemberRoleInput(e.target.value)}
                    disabled={modalLoading}
                    className="w-full rounded-xl border border-slate-800 bg-slate-950 px-3.5 py-2.5 text-xs text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {['Product Manager', 'NLP Engineer', 'Data Analyst', 'QA Lead'].map((rolePreset) => (
                      <button
                        key={rolePreset}
                        type="button"
                        onClick={() => setMemberRoleInput(rolePreset)}
                        className={`rounded-lg border px-2 py-0.5 text-[10px] transition-colors cursor-pointer ${
                          memberRoleInput === rolePreset
                            ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300'
                            : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {rolePreset}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    onClick={closeModal}
                    disabled={modalLoading}
                    className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-750 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={modalLoading}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 transition-all cursor-pointer disabled:opacity-50"
                  >
                    {modalLoading ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Adding...</span>
                      </>
                    ) : (
                      <span>Create</span>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
