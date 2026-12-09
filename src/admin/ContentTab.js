import { useState } from 'react';
import aboutPhotoSrc from '../aboutPhotoSrc';
import resizeImage from '../resizeImage';
import { useAdminData } from './AdminData';
import SettingsGate from './SettingsGate';

// Content tab: the vet clinic list, the packing list and the About page
// photos. List edits stay local until their Save button; About photo
// Upload/Remove are immediate, since they touch real Storage files.
// Lists start from the settings row loaded at sign-in (see SettingsGate).

const textInput = { flex: 1, padding: '6px 10px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.9rem' };
const rowInput = { flex: 1, padding: '4px 8px', border: '1.5px solid #D5D9DE', borderRadius: 6, fontSize: '0.85rem', fontFamily: 'inherit' };
const smallBtn = { padding: '4px 10px', fontSize: '0.78rem' };
const arrowBtn = { padding: '4px 8px', fontSize: '0.78rem' };

// Swaps item `index` with its neighbor in `direction` (-1 up, +1 down).
function moved(list, index, direction) {
  const target = index + direction;
  if (target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

export default function ContentTab() {
  return <SettingsGate><ContentEditor /></SettingsGate>;
}

function ContentEditor() {
  const { pw, api, settings, adminSettings: saved, saveSettings, savingSettings } = useAdminData();
  const [editVets, setEditVets] = useState(saved.vets || []);
  const [newVetText, setNewVetText] = useState('');
  const [editPackingList, setEditPackingList] = useState(saved.packingList || []);
  const [newPackingItemText, setNewPackingItemText] = useState('');
  const [editAboutPhotos, setEditAboutPhotos] = useState(saved.aboutPhotos || []);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [deletingPhotoPath, setDeletingPhotoPath] = useState(null);
  const [photoActionError, setPhotoActionError] = useState('');
  const [settingsError, setSettingsError] = useState('');

  async function save(updates) {
    setSettingsError('');
    const { data, error } = await saveSettings(updates);
    if (error) {
      setSettingsError(error);
      return;
    }
    setEditVets(data.vets);
    if (data.packingList) setEditPackingList(data.packingList);
    if (updates.aboutPhotos !== undefined && Array.isArray(data.aboutPhotos)) setEditAboutPhotos(data.aboutPhotos);
  }

  function addVet() {
    const name = newVetText.trim();
    if (!name) return;
    setEditVets(v => [...v, name]);
    setNewVetText('');
  }

  function addPackingItem() {
    const item = newPackingItemText.trim();
    if (!item) return;
    setEditPackingList(l => [...l, item]);
    setNewPackingItemText('');
  }

  async function uploadPhoto(file) {
    if (!file) return;
    setUploadingPhoto(true);
    setPhotoActionError('');
    const form = new FormData();
    form.append('password', pw);
    // Shrunk first (Nov 3, 2026) - full-size phone photos used up
    // Supabase's bandwidth quota. See resizeImage.
    form.append('file', await resizeImage(file));
    const { data, error } = await api.aboutPhotos(form);
    setUploadingPhoto(false);
    if (error) {
      setPhotoActionError(data?.error || 'Failed to upload. Please try again.');
      return;
    }
    settings.setAboutPhotos(data.aboutPhotos);
    setEditAboutPhotos(data.aboutPhotos);
  }

  async function removePhoto(path) {
    setDeletingPhotoPath(path);
    setPhotoActionError('');
    const { data, error } = await api.aboutPhotos({ password: pw, action: 'delete', path });
    setDeletingPhotoPath(null);
    if (error) {
      setPhotoActionError(data?.error || 'Failed to remove. Please try again.');
      return;
    }
    settings.setAboutPhotos(data.aboutPhotos);
    setEditAboutPhotos(data.aboutPhotos);
  }

  return (
    <>
      <div className="rate-setting vet-editor">
        <label className="field-label">Vet Clinics (booking form dropdown)</label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
          {editVets.map((v, i) => (
            <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: '0.85rem' }}>
              <span style={{ flex: 1 }}>{v}</span>
              <button className="btn-secondary" style={smallBtn} onClick={() => setEditVets(list => list.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            placeholder="Clinic Name — (415) 555-0100"
            value={newVetText}
            onChange={e => setNewVetText(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addVet()}
            style={textInput}
          />
          <button className="btn-secondary" style={{ padding: '6px 14px' }} onClick={addVet}>Add</button>
        </div>
        <div style={{ marginTop: 8 }}>
          <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => save({ vets: editVets })}>Save Vet List</button>
        </div>
      </div>

      <div className="rate-setting packing-editor">
        <label className="field-label">Packing List (shown in reminder texts)</label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
          {editPackingList.map((item, i) => (
            <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.85rem' }}>
              <input
                aria-label={`Packing list item ${i + 1}`}
                value={item}
                onChange={e => setEditPackingList(l => l.map((it, j) => (j === i ? e.target.value : it)))}
                style={rowInput}
              />
              <button className="btn-secondary" aria-label={`Move item ${i + 1} up`} style={arrowBtn} disabled={i === 0} onClick={() => setEditPackingList(l => moved(l, i, -1))}>↑</button>
              <button className="btn-secondary" aria-label={`Move item ${i + 1} down`} style={arrowBtn} disabled={i === editPackingList.length - 1} onClick={() => setEditPackingList(l => moved(l, i, 1))}>↓</button>
              <button className="btn-secondary" style={smallBtn} onClick={() => setEditPackingList(l => l.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input
            placeholder="Item to bring"
            value={newPackingItemText}
            onChange={e => setNewPackingItemText(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addPackingItem()}
            style={textInput}
          />
          <button className="btn-secondary" style={{ padding: '6px 14px' }} onClick={addPackingItem}>Add</button>
        </div>
        <div style={{ marginTop: 8 }}>
          <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => save({ packingList: editPackingList })}>Save Packing List</button>
        </div>
      </div>

      <div className="rate-setting about-photos-editor">
        <label className="field-label">About Photos (shown on the home page)</label>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 8 }}>
          {editAboutPhotos.map((p, i) => (
            <div key={p.path || p.src || i} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: '0.85rem' }}>
              <img src={aboutPhotoSrc(p)} alt={p.alt} style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6, flexShrink: 0 }} />
              <input
                aria-label={`Photo ${i + 1} alt text`}
                placeholder="Alt text"
                value={p.alt}
                onChange={e => setEditAboutPhotos(list => list.map((ph, j) => (j === i ? { ...ph, alt: e.target.value } : ph)))}
                style={rowInput}
              />
              <button className="btn-secondary" aria-label={`Move photo ${i + 1} up`} style={arrowBtn} disabled={i === 0} onClick={() => setEditAboutPhotos(l => moved(l, i, -1))}>↑</button>
              <button className="btn-secondary" aria-label={`Move photo ${i + 1} down`} style={arrowBtn} disabled={i === editAboutPhotos.length - 1} onClick={() => setEditAboutPhotos(l => moved(l, i, 1))}>↓</button>
              <button
                className="btn-secondary"
                style={smallBtn}
                disabled={!p.path || deletingPhotoPath === p.path}
                onClick={() => removePhoto(p.path)}
              >
                {deletingPhotoPath === p.path ? 'Removing...' : 'Remove'}
              </button>
            </div>
          ))}
          {editAboutPhotos.length === 0 && <p className="empty" style={{ padding: '8px 0' }}>No photos yet.</p>}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            type="file"
            accept="image/*"
            aria-label="Upload a photo"
            disabled={uploadingPhoto}
            onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; uploadPhoto(file); }}
          />
          {uploadingPhoto && <span style={{ fontSize: '0.78rem', color: '#6B7A8A' }}>Uploading...</span>}
        </div>
        {photoActionError && <div className="field-error" style={{ marginTop: 6 }}>{photoActionError}</div>}
        <div style={{ marginTop: 8 }}>
          <button className="btn-primary" style={{ padding: '6px 14px' }} disabled={savingSettings} onClick={() => save({ aboutPhotos: editAboutPhotos })}>Save Photo Order</button>
        </div>
      </div>
      {settingsError && <div className="field-error" style={{ marginBottom: 12 }}>{settingsError}</div>}
    </>
  );
}
