import { spawn } from 'node:child_process';
import { startApp } from './app.ts';
import { preparePaths } from './paths.ts';
import { lanAddresses } from './network.ts';

const port = Number(process.env.PORT ?? 8080);

try {
  const app = await startApp({ port, ...preparePaths(), resume: !process.argv.includes('--new') });
  const url = `http://localhost:${app.port}/host`;
  const lan = lanAddresses()[0]?.address;
  console.log(`\nHive Mind is running.\n  On this computer, open: ${url}`);
  console.log(lan ? `  Phones join at:        http://${lan}:${app.port}` : '  No Wi-Fi address found. Connect to a network so phones can join.');
  if (!process.argv.includes('--no-open')) {
    const [command, args] = process.platform === 'darwin' ? ['open', [url]]
      : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
    spawn(command as string, args as string[], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  }
} catch (error) {
  const e = error as NodeJS.ErrnoException;
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Is Hive Mind already running? Or set PORT=8090.` : e.message);
  process.exit(1);
}
