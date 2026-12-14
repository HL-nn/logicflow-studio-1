import React, { useState } from 'react';
import { BookOpen, FolderOpen, PlusCircle, Sparkles, Trash2, X } from 'lucide-react';
import { DEMO_PRESETS, DemoPreset } from '../presets/demoCircuits';
import { SavedProject } from '../types/circuit';

export interface ProjectsModalProps {
  savedProjects: SavedProject[];
  currentProjectName: string;
  onClose: () => void;
  onLoadPreset: (preset: DemoPreset) => void;
  onSaveCurrentAsNew: (name: string) => void;
  onLoadSavedProject: (project: SavedProject) => void;
  onDeleteSavedProject: (id: string) => void;
  onNewBlankProject: () => void;
}

export const ProjectsModal: React.FC<ProjectsModalProps> = ({
  savedProjects,
  currentProjectName,
  onClose,
  onLoadPreset,
  onSaveCurrentAsNew,
  onLoadSavedProject,
  onDeleteSavedProject,
  onNewBlankProject,
}) => {
  const [tab, setTab] = useState<'presets' | 'saved'>('presets');
  const [saveTitle, setSaveTitle] = useState(currentProjectName || 'Моя схема');

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-window modal-lg" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <FolderOpen size={18} className="accent-icon" />
            <h2>Библиотека демонстрационных схем и проектов</h2>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="projects-tabs-bar">
            <div className="notation-tabs">
              <button
                type="button"
                className={tab === 'presets' ? 'active' : ''}
                onClick={() => setTab('presets')}
              >
                <Sparkles size={14} /> Учебные схемы ({DEMO_PRESETS.length})
              </button>
              <button
                type="button"
                className={tab === 'saved' ? 'active' : ''}
                onClick={() => setTab('saved')}
              >
                <BookOpen size={14} /> Сохранённые в браузере ({savedProjects.length})
              </button>
            </div>

            <button
              type="button"
              className="btn-secondary"
              onClick={() => {
                onNewBlankProject();
                onClose();
              }}
            >
              <PlusCircle size={14} /> Чистый лист
            </button>
          </div>

          {tab === 'presets' ? (
            <div className="presets-grid">
              {DEMO_PRESETS.map((preset) => (
                <div key={preset.id} className="preset-card">
                  <div className="preset-top">
                    <span className="preset-badge">{preset.badge}</span>
                    <span className="preset-stats">
                      {preset.graph.nodes.length} узл · {preset.graph.wires.length} пров
                    </span>
                  </div>
                  <h3>{preset.title}</h3>
                  <p>{preset.subtitle}</p>
                  <button
                    type="button"
                    className="btn-primary full-w"
                    onClick={() => {
                      onLoadPreset(preset);
                      onClose();
                    }}
                  >
                    Открыть схему в редакторе
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="saved-projects-section">
              <form
                className="save-new-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!saveTitle.trim()) return;
                  onSaveCurrentAsNew(saveTitle.trim());
                }}
              >
                <input
                  type="text"
                  value={saveTitle}
                  onChange={(e) => setSaveTitle(e.target.value)}
                  placeholder="Название для сохранения текущей схемы..."
                />
                <button type="submit" className="btn-primary">
                  Сохранить копию
                </button>
              </form>

              {savedProjects.length === 0 ? (
                <div className="empty-analysis-box">
                  <p>
                    У вас пока нет отдельных сохранённых копий схем (текущий холст
                    автоматически сохраняется в localStorage при каждом изменении).
                  </p>
                </div>
              ) : (
                <div className="saved-list">
                  {savedProjects.map((proj) => (
                    <div key={proj.id} className="saved-row">
                      <div className="saved-info">
                        <strong>{proj.name}</strong>
                        <span>
                          Обновлено:{' '}
                          {new Date(proj.updatedAt).toLocaleString('ru-RU')} ·{' '}
                          {proj.graph.nodes.length} элементов
                        </span>
                      </div>
                      <div className="saved-actions">
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => {
                            onLoadSavedProject(proj);
                            onClose();
                          }}
                        >
                          Загрузить
                        </button>
                        <button
                          type="button"
                          className="btn-danger icon-btn"
                          onClick={() => onDeleteSavedProject(proj.id)}
                          title="Удалить проект"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
