/// <reference types="https://esm.sh/@supabase/functions-js/src/edge-runtime.d.ts" />

import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient, SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import type { PostgrestError } from 'https://esm.sh/@supabase/postgrest-js@1' // Import specific error type

// Assuming shared CORS headers are defined here or imported correctly
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

interface RequestBody {
  zoneId: string;
}

// Define the structure of the data fetched from Supabase
interface ForecastRecord {
  id: string;
  zone_id: string;
  zone_name: string;
  fetched_at: string;
  marine_forecast_periods: {
    period_name: string;
    forecast_text: string;
    wind_direction: string;
    wind_speed_kts: number;
    wave_height_ft: number;
  }[];
  marine_forecast_advisories: {
    advisory_text: string;
  }[];
}

console.log(`Function "marine-forecast" up and running!`);

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { zoneId }: RequestBody = await req.json();

    if (!zoneId) {
      return new Response(
        JSON.stringify({ error: 'Missing zone ID', details: 'A valid zone ID is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const normalizedZoneId = zoneId.toUpperCase();
    if (!normalizedZoneId.startsWith('PKZ')) {
      return new Response(
        JSON.stringify({ error: 'Invalid zone ID', details: 'Zone ID must start with PKZ for marine zones' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Create Supabase client
    // Access environment variables using Deno.env
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');

    if (!supabaseUrl || !supabaseAnonKey) {
        console.error('Missing SUPABASE_URL or SUPABASE_ANON_KEY environment variables.');
        throw new Error('Server configuration error.'); // Don't expose details
    }

    const supabaseClient: SupabaseClient = createClient(
      supabaseUrl,
      supabaseAnonKey,
      {
        global: { headers: { Authorization: req.headers.get('Authorization')! } },
        auth: {
          persistSession: false // Important for Edge Functions
        }
      }
    );

    // Fetch the latest forecast for the requested zone from the database
    console.log(`Fetching latest forecast for zone: ${normalizedZoneId}`);
    // Explicitly type the error
    let dbError: PostgrestError | null = null;
    const { data, error } = await supabaseClient
      .from('marine_forecasts')
      .select(`
        id,
        zone_id,
        zone_name,
        fetched_at,
        marine_forecast_periods (
          period_name,
          forecast_text,
          wind_direction,
          wind_speed_kts,
          wave_height_ft
        ),
        marine_forecast_advisories (
          advisory_text
        )
      `)
      .eq('zone_id', normalizedZoneId)
      .order('fetched_at', { ascending: false })
      .limit(1)
      .maybeSingle(); 
      
    dbError = error;

    if (dbError) {
      console.error('Error fetching forecast from DB:', dbError);
      // Don't expose detailed DB errors to the client
      return new Response(
        JSON.stringify({ error: 'Database query failed' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!data) {
        console.log(`No forecast found for zone ${normalizedZoneId} in DB`);
        return new Response(
            JSON.stringify({ error: 'Forecast not found', details: `No forecast data available for zone ${normalizedZoneId} in the database.` }),
            { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }

    const forecastData = data as ForecastRecord; // Cast data to our defined interface
    console.log(`Found forecast fetched at: ${forecastData.fetched_at}`);

    // Structure the response
    const responsePayload = {
      zone: {
        id: forecastData.zone_id,
        name: forecastData.zone_name || `Marine Zone ${forecastData.zone_id}`
      },
      advisories: forecastData.marine_forecast_advisories?.map(adv => adv.advisory_text) ?? [], // Handle potential null
      forecast: forecastData.marine_forecast_periods?.map(period => ({ // Handle potential null
        name: period.period_name,
        text: period.forecast_text,
        windDirection: period.wind_direction,
        windSpeed: period.wind_speed_kts,
        waveHeight: period.wave_height_ft
      })) ?? []
    };

    return new Response(
      JSON.stringify(responsePayload),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error("Error in Edge Function:", error);
    const errorMessage = error instanceof Error ? error.message : 'An unknown error occurred';
    return new Response(
      JSON.stringify({ error: 'Internal server error', details: errorMessage }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});

// NOTE: The parseMarineForecastHtml function is no longer needed and has been removed. 