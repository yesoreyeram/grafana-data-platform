import { AppPlugin } from '@grafana/data';
import { Studio } from './prototype/Studio';

export const plugin = new AppPlugin().setRootPage(Studio);
