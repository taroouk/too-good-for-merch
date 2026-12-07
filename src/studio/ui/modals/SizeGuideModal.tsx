import { useEscapeToClose } from "src/studio/ui/modals/useEscapeToClose";
import { isBackdropClick } from "src/studio/ui/modals/modal-a11y";
import { useModalDialog } from "src/studio/ui/modals/useModalDialog";

// Size chart shown in the Studio (Fix List 1.6). Chest is measured flat, side to side.
// PENDING FACTORY CONFIRMATION: these figures come from the Fix List and are marked there as
// examples; replace them here (the only place they live) once the factory confirms.
export const SIZE_CHART: ReadonlyArray<{ size: string; chestCm: number; lengthCm: number }> = [
  { size: "S", chestCm: 51, lengthCm: 68 },
  { size: "M", chestCm: 54, lengthCm: 70 },
  { size: "L", chestCm: 57, lengthCm: 72 },
  { size: "XL", chestCm: 60, lengthCm: 74 },
];

export const SIZE_GUIDE_MODEL_NOTE = "Model is 5'8\" and wears size S.";

type SizeGuideModalProps = {
  modelNote: string;
  onClose: () => void;
};

export default function SizeGuideModal({ modelNote, onClose }: SizeGuideModalProps) {
  useEscapeToClose(onClose);
  const panelRef = useModalDialog<HTMLDivElement>(true);

  return (
    <div
      className="studio-modal-overlay"
      onClick={(event) => {
        if (isBackdropClick(event.target, event.currentTarget)) onClose();
      }}
    >
      <div
        ref={panelRef}
        className="studio-custom-request-modal studio-modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="size-guide-modal-title"
        tabIndex={-1}
      >
        <button type="button" onClick={onClose} className="studio-modal-close" aria-label="Close size guide">
          ×
        </button>

        <div className="studio-modal-scroll">
          <h2 id="size-guide-modal-title" className="studio-custom-request-title">Size Guide</h2>

          <table className="studio-size-table">
            <thead>
              <tr>
                <th scope="col">Size</th>
                <th scope="col">Chest (cm)</th>
                <th scope="col">Length (cm)</th>
              </tr>
            </thead>
            <tbody>
              {SIZE_CHART.map((row) => (
                <tr key={row.size}>
                  <th scope="row">{row.size}</th>
                  <td>{row.chestCm}</td>
                  <td>{row.lengthCm}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <p className="studio-custom-request-copy" style={{ marginTop: 14 }}>{modelNote}</p>
        </div>
      </div>
    </div>
  );
}
