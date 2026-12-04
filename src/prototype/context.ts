import { State } from './model';
import { Services } from './services';
export interface PageProps {
  state: State;
  services: Services;
  focus?: string;
  go(page: string, focus?: string): void;
}
