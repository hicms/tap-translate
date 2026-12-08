import { mountPage } from '../../ui/mount';
import { WorkspaceApp } from './app';

void mountPage((settings) => <WorkspaceApp settings={settings} />);
