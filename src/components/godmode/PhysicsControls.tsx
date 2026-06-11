/**
 * Controls for global physics properties.
 */

import { useWorldStore } from '../../store/worldStore';
import { Slider } from '../ui/Slider';
import { Panel } from '../ui/Panel';
import { STRINGS } from '../../constants/strings';

export const PhysicsControls: React.FC = () => {
  const { gravity, setGravity, globalFriction, setGlobalFriction } = useWorldStore();

  return (
    <Panel className="p-4 border-none bg-transparent">
      <h3 className="text-[10px] font-bold text-text-tertiary uppercase tracking-widest mb-4">
        {STRINGS.GOD_MODE.PHYSICS}
      </h3>
      <div className="space-y-6">
        <Slider
          label={STRINGS.GOD_MODE.GRAVITY}
          min={-20}
          max={0}
          step={0.1}
          value={gravity}
          onChange={(e) => setGravity(parseFloat(e.target.value))}
        />
        <Slider
          label={STRINGS.GOD_MODE.FRICTION}
          min={0}
          max={1}
          step={0.01}
          value={globalFriction}
          onChange={(e) => setGlobalFriction(parseFloat(e.target.value))}
        />
      </div>
    </Panel>
  );
};
