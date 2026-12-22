import { render } from 'preact';
import '@/ui/app.css';
import { installWorkerTimers } from '@/rpc/worker-timer';
import { App } from './App';

installWorkerTimers();
render(<App />, document.getElementById('root')!);
