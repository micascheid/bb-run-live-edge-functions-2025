import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { corsHeaders } from '../_shared/cors.ts';

console.log('Edge function "send-feedback-to-telegram" invoked.');

serve(async (req) => {
  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { feedbackText } = await req.json();
    console.log('Received feedbackText:', feedbackText);

    if (!feedbackText || typeof feedbackText !== 'string' || feedbackText.trim() === '') {
      console.error('Feedback text is empty or invalid.');
      return new Response(
        JSON.stringify({ error: 'Feedback text is required and must be a non-empty string.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    // Add character limit validation
    const MAX_FEEDBACK_LENGTH = 300;
    if (feedbackText.length > MAX_FEEDBACK_LENGTH) {
      console.error(`Feedback text exceeds ${MAX_FEEDBACK_LENGTH} characters.`);
      return new Response(
        JSON.stringify({ error: `Feedback must be ${MAX_FEEDBACK_LENGTH} characters or less.` }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    const botToken = Deno.env.get('TELEGRAM_BOT_TOKEN');
    const chatId = Deno.env.get('TELEGRAM_CHAT_ID');

    if (!botToken || !chatId) {
      console.error('TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is not set in environment variables.');
      return new Response(
        JSON.stringify({ error: 'Telegram bot configuration is missing on the server.' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    const telegramApiUrl = `https://api.telegram.org/bot${botToken}/sendMessage`;
    const messagePayload = {
      chat_id: chatId,
      text: `${feedbackText}`,
      parse_mode: 'Markdown' // Optional: use 'HTML' or remove if not needed
    };

    console.log('Sending message to Telegram:', JSON.stringify(messagePayload));
    const response = await fetch(telegramApiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messagePayload),
    });

    const responseData = await response.json();
    console.log('Telegram API response:', responseData);

    if (!response.ok || !responseData.ok) {
      console.error('Failed to send message to Telegram:', responseData);
      return new Response(
        JSON.stringify({ error: 'Failed to send feedback to Telegram.', details: responseData }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
      );
    }

    console.log('Feedback successfully sent to Telegram.');
    return new Response(
      JSON.stringify({ message: 'Feedback sent successfully!' }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );

  } catch (error) {
    let errorMessage = 'An unexpected error occurred.';
    if (error instanceof Error) {
      errorMessage = error.message;
    } else if (typeof error === 'string') {
      errorMessage = error;
    }
    console.error('Error processing request:', error);
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 500 }
    );
  }
}); 