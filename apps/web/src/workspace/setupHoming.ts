/**
 * The setup wizard's homing answer for the machine chosen now. "No limit switches" means the person sets machine zero
 * by hand (Set machine zero, G28.3), so Home and its setup hints are not offered for it. The setup record names the
 * machine it was made for; another machine keeps the default.
 */
import { setupView } from './cloud/setupSync.ts';
import { selectedMachineStore } from './library.ts';

export function setUpWithoutSwitches(): boolean {
  const record = setupView.value.record;
  return record?.homing === 'none' && record.machineId !== null && record.machineId === selectedMachineStore.value.value;
}
