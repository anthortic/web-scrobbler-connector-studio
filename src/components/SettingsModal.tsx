import React, { useEffect, useState } from 'react';
import { FolderOpen, X, Save } from 'lucide-react';
import type { AppSettings } from '../../shared/types';

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (next: AppSettings) => Promise<void>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  onClose,
  onSave,
}) => {
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(settings);
  }, [settings, open]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(form);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">Studio Settings</h2>
          <button
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div>
            <label className="block font-medium text-slate-300 mb-1">
              Local Repository Directory
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                required
                value={form.repoDir}
                onChange={(e) => setForm({ ...form, repoDir: e.target.value })}
                placeholder="/Users/you/web-scrobbler"
                className="flex-1 px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-slate-200 font-mono focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={async () => {
                  const dir = await window.studioApi.pickDirectory();
                  if (dir) setForm({ ...form, repoDir: dir });
                }}
                className="px-3 py-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 inline-flex items-center gap-1"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Browse
              </button>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-300 mb-1">
              GitHub Personal Access Token (Classic PAT with{' '}
              <code className="text-indigo-400">public_repo</code> /{' '}
              <code className="text-indigo-400">workflow</code>)
            </label>
            <input
              type="password"
              value={form.githubToken}
              onChange={(e) => setForm({ ...form, githubToken: e.target.value })}
              placeholder="ghp_xxxxxxxxxxxxxxxxxxxx"
              className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-slate-200 font-mono focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block font-medium text-slate-300 mb-1">
                Gemini API Key (<code className="text-indigo-400">@google/genai</code>)
              </label>
              <input
                type="password"
                value={form.geminiApiKey}
                onChange={(e) => setForm({ ...form, geminiApiKey: e.target.value })}
                placeholder="AIzaSy..."
                className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-slate-200 font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-300 mb-1">Gemini Model</label>
              <input
                type="text"
                value={form.geminiModel}
                onChange={(e) => setForm({ ...form, geminiModel: e.target.value })}
                placeholder="gemini-3.8-flash"
                className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-slate-200 font-mono focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-300 mb-1">Analysis Engine</label>
            <select
              value={form.analysisMode || 'local-first'}
              onChange={(e) =>
                setForm({
                  ...form,
                  analysisMode: e.target.value as AppSettings['analysisMode'],
                })
              }
              className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="local-first">
                Local Pattern Recognition → Gemini API Failsafe (Recommended)
              </option>
              <option value="local-only">
                Local Pattern Recognition Only (Offline / No API calls)
              </option>
              <option value="gemini-only">Always Use Gemini API</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-300 mb-1">
              Gemini Thinking Depth
            </label>
            <select
              value={form.geminiThinkingLevel || 'auto'}
              onChange={(e) =>
                setForm({
                  ...form,
                  geminiThinkingLevel: e.target.value as AppSettings['geminiThinkingLevel'],
                })
              }
              className="w-full px-3 py-2 rounded-md bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-indigo-500"
            >
              <option value="auto">Auto (Model Default)</option>
              <option value="low">Low (Fastest responses)</option>
              <option value="medium">Medium (Balanced speed &amp; accuracy)</option>
              <option value="high">High (Deepest analysis, slower)</option>
            </select>
          </div>

          <div className="pt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
