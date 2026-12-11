import { google } from 'googleapis';
import { config } from '../config/env.js';
import { createServer } from 'http';
import { URL } from 'url';
import open from 'open';

/**
 * YouTube OAuth2 Authentication Helper
 *
 * Generates a consent URL, starts a local callback server,
 * exchanges the authorization code for tokens, and prints the refresh token.
 */

const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
];

const REDIRECT_URI = 'http://localhost:3000/oauth2callback';

async function main(): Promise<void> {
  console.log('🔐 YouTube OAuth2 Authentication Helper');
  console.log('========================================\n');

  // Validate required config
  if (!config.YT_CLIENT_ID || !config.YT_CLIENT_SECRET) {
    console.error('❌ Missing YT_CLIENT_ID or YT_CLIENT_SECRET in .env');
    console.log('   Please add them to your .env file first.');
    process.exit(1);
  }

  const oauth2Client = new google.auth.OAuth2(
    config.YT_CLIENT_ID,
    config.YT_CLIENT_SECRET,
    REDIRECT_URI
  );

  // Generate the consent URL
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent', // Force consent to get refresh token
  });

  console.log('📋 OAuth2 Configuration:');
  console.log(`   Client ID: ${config.YT_CLIENT_ID}`);
  console.log(`   Redirect URI: ${REDIRECT_URI}`);
  console.log(`   Scopes: ${SCOPES.join(', ')}\n`);

  console.log('🌐 Opening browser for Google consent...');
  console.log(`   If browser doesn't open, visit:\n   ${authUrl}\n`);

  // Try to open browser
  try {
    await open(authUrl);
  } catch {
    console.log('   (Could not auto-open browser - please copy the URL above)');
  }

  // Start local callback server
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '', `http://${req.headers.host}`);
      const code = url.searchParams.get('code');
      const error = url.searchParams.get('error');

      if (error) {
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end(`
          <html><body style="font-family: sans-serif; padding: 40px; text-align: center;">
            <h1>❌ Authorization Failed</h1>
            <p>Error: ${error}</p>
            <p>${url.searchParams.get('error_description') || ''}</p>
          </body></html>
        `);
        server.close();
        return;
      }

      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html' });
        res.end(`
          <html><body style="font-family: sans-serif; padding: 40px; text-align: center;">
            <h1>❌ No Authorization Code</h1>
            <p>No code parameter received.</p>
          </body></html>
        `);
        server.close();
        return;
      }

      // Exchange code for tokens
      console.log('🔄 Exchanging authorization code for tokens...');
      const { tokens } = await oauth2Client.getToken(code);

      oauth2Client.setCredentials(tokens);

      // Verify the token works by fetching channel info
      const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
      const channelResponse = await youtube.channels.list({
        part: ['snippet', 'statistics'],
        mine: true,
      });

      const channel = channelResponse.data.items?.[0];

      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <html><body style="font-family: sans-serif; padding: 40px; text-align: center; max-width: 600px; margin: 0 auto;">
          <h1>✅ Authentication Successful!</h1>
          <p>You can close this window and return to the terminal.</p>
          ${channel ? `
            <div style="background: #f5f5f5; padding: 20px; border-radius: 8px; margin: 20px 0; text-align: left;">
              <h3>📺 Connected Channel:</h3>
              <p><strong>Name:</strong> ${channel.snippet?.title}</p>
              <p><strong>ID:</strong> ${channel.id}</p>
              <p><strong>Subscribers:</strong> ${channel.statistics?.subscriberCount || 'Hidden'}</p>
              <p><strong>Videos:</strong> ${channel.statistics?.videoCount || '0'}</p>
            </div>
          ` : ''}
        </body></html>
      `);

      console.log('\n✅ Authentication successful!\n');

      if (channel) {
        console.log('📺 Connected Channel:');
        console.log(`   Name: ${channel.snippet?.title}`);
        console.log(`   ID: ${channel.id}`);
        console.log(`   Subscribers: ${channel.statistics?.subscriberCount || 'Hidden'}`);
        console.log(`   Videos: ${channel.statistics?.videoCount || '0'}\n`);
      }

      if (tokens.refresh_token) {
        console.log('🔑 YOUR REFRESH TOKEN (copy this to .env):');
        console.log('----------------------------------------');
        console.log(`YT_REFRESH_TOKEN=${tokens.refresh_token}`);
        console.log('----------------------------------------\n');

        console.log('📝 Next steps:');
        console.log('   1. Copy the YT_REFRESH_TOKEN above');
        console.log('   2. Add it to your .env file');
        console.log('   3. Also set YT_CHANNEL_ID to the channel ID shown above');
        console.log('   4. Run the pipeline: npm run pipeline\n');
      } else {
        console.log('⚠️ No refresh token received!');
        console.log('   This happens if you\'ve already authorized this app before.');
        console.log('   Go to https://myaccount.google.com/permissions and revoke access,');
        console.log('   then run this script again.\n');
      }

      server.close();
      process.exit(0);

    } catch (err) {
      console.error('❌ Token exchange failed:', err);
      res.writeHead(500, { 'Content-Type': 'text/html' });
      res.end(`
        <html><body style="font-family: sans-serif; padding: 40px; text-align: center;">
          <h1>❌ Server Error</h1>
          <p>${err instanceof Error ? err.message : 'Unknown error'}</p>
        </body></html>
      `);
      server.close();
      process.exit(1);
    }
  });

  server.listen(3000, () => {
    console.log('🟢 Callback server listening on http://localhost:3000');
    console.log('   Waiting for Google redirect...\n');
  });

  // Handle timeout
  setTimeout(() => {
    console.log('⏰ Timeout: No callback received within 5 minutes');
    server.close();
    process.exit(1);
  }, 5 * 60 * 1000);
}

// Also support manual code entry
async function manualMode(): Promise<void> {
  console.log('🔐 YouTube OAuth2 - Manual Mode');
  console.log('================================\n');

  const oauth2Client = new google.auth.OAuth2(
    config.YT_CLIENT_ID,
    config.YT_CLIENT_SECRET,
    REDIRECT_URI
  );

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent',
  });

  console.log('Visit this URL in your browser:');
  console.log(authUrl);
  console.log('');

  // Read from stdin
  const readline = await import('readline');
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  const code = await new Promise<string>((resolve) => {
    rl.question('Paste the authorization code here: ', (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });

  if (!code) {
    console.log('No code provided.');
    process.exit(1);
  }

  try {
    console.log('\n🔄 Exchanging code for tokens...');
    const { tokens } = await oauth2Client.getToken(code);

    if (tokens.refresh_token) {
      console.log('\n✅ Success!');
      console.log('----------------------------------------');
      console.log(`YT_REFRESH_TOKEN=${tokens.refresh_token}`);
      console.log('----------------------------------------\n');
    } else {
      console.log('⚠️ No refresh token received. Revoke access and try again.');
    }
  } catch (err) {
    console.error('❌ Failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

// Check for manual flag
const args = process.argv.slice(2);
if (args.includes('--manual') || args.includes('-m')) {
  await manualMode();
} else {
  await main();
}