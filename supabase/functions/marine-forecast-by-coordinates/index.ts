import "jsr:@supabase/functions-js/edge-runtime.d.ts"
// @ts-ignore
import { serve } from "https://deno.land/std@0.168.0/http/server.ts"

interface RequestBody {
  lat: number;
  lon: number;
}

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const NOAA_HEADERS = {
  'User-Agent': '(BearByte Marine Forecast, contact@bearbyte.com)',
  'Accept': 'application/geo+json'
}

interface ForecastPeriod {
  name: string;
  text: string;
  windDirection: string;
  windSpeed: number;
  waveHeight: number;
}

interface MarineForecast {
  zoneName: string;
  advisories: string[];
  forecast: ForecastPeriod[];
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const { lat, lon } = await req.json() as RequestBody

    if (!lat || !lon) {
      return new Response(
        JSON.stringify({ 
          error: 'Missing coordinates',
          details: 'Both latitude and longitude are required'
        }),
        { 
          status: 400,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      )
    }

    // Round coordinates to 4 decimal places as required by NOAA API
    const roundedLat = Number(lat.toFixed(4))
    const roundedLon = Number(lon.toFixed(4))

    // Get the points data for these coordinates
    const pointsResponse = await fetch(
      `https://api.weather.gov/points/${roundedLat},${roundedLon}`,
      { headers: NOAA_HEADERS }
    )

    if (!pointsResponse.ok) {
      return new Response(
        JSON.stringify({ 
          error: 'Failed to get location data',
          details: await pointsResponse.text()
        }),
        { 
          status: 502,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      )
    }

    const pointsData = await pointsResponse.json()
    
    // Extract the marine zone ID from the forecastZone URL
    const forecastZoneUrl = pointsData.properties.forecastZone
    console.log("Forecast Zone URL:", forecastZoneUrl)
    
    // Extract the zone ID from the URL (e.g., "PKZ761" from "https://api.weather.gov/zones/forecast/PKZ761")
    const zoneId = forecastZoneUrl.split('/').pop()
    console.log("Extracted Zone ID:", zoneId)

    if (!zoneId) {
      return new Response(
        JSON.stringify({ 
          error: 'Invalid zone ID',
          details: 'Could not extract zone ID from NOAA response'
        }),
        { 
          status: 502,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      )
    }

    // Get the marine forecast from the marine.weather.gov website
    const marineForecastUrl = `https://marine.weather.gov/MapClick.php?zoneid=${zoneId.toLowerCase()}`
    console.log("Marine Forecast URL:", marineForecastUrl)
    
    const forecastResponse = await fetch(
      marineForecastUrl,
      { 
        headers: {
          'User-Agent': '(BearByte Marine Forecast, contact@bearbyte.com)',
          'Accept': 'text/html'
        }
      }
    )

    if (!forecastResponse.ok) {
      return new Response(
        JSON.stringify({ 
          error: 'Failed to get marine forecast',
          details: await forecastResponse.text()
        }),
        { 
          status: 502,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' }
        }
      )
    }

    const htmlContent = await forecastResponse.text()
    
    // Add debugging for HTML content
    console.log("HTML Response Length:", htmlContent.length)
    console.log("HTML First 500 chars:", htmlContent.substring(0, 500))
    
    // Check for the presence of key elements
    console.log("Contains detailed-forecast-body:", htmlContent.includes("detailed-forecast-body"))
    console.log("Contains row-forecast:", htmlContent.includes("row-forecast"))
    console.log("Contains forecast-label:", htmlContent.includes("forecast-label"))
    console.log("Contains forecast-text:", htmlContent.includes("forecast-text"))
    
    // Parse the HTML to extract forecast data and advisories
    const forecastData = parseMarineForecastHtml(htmlContent)
    
    // Include the relative location data from the points response
    return new Response(
      JSON.stringify({
        zone: {
          id: zoneId,
          name: forecastData.zoneName || `Marine Zone ${zoneId}`
        },
        location: {
          coordinates: { lat: roundedLat, lon: roundedLon },
          nearestCity: pointsData.properties.relativeLocation.properties.city,
          state: pointsData.properties.relativeLocation.properties.state,
          distance: pointsData.properties.relativeLocation.properties.distance,
          bearing: pointsData.properties.relativeLocation.properties.bearing
        },
        advisories: forecastData.advisories,
        forecast: forecastData.forecast
      }),
      { 
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    )

  } catch (error) {
    console.log("Error:", error)
    return new Response(
      JSON.stringify({ 
        error: 'Internal server error',
        details: error.message
      }),
      { 
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' }
      }
    )
  }
})

/**
 * Parse the marine forecast HTML to extract forecast data and advisories
 */
function parseMarineForecastHtml(html: string): MarineForecast {
  try {
    console.log("Starting HTML parsing");
    
    // Extract zone name from the panel title
    const zoneNameMatch = html.match(/<h1 class="panel-title">([^<]+)<\/h1>/);
    const zoneName = zoneNameMatch ? zoneNameMatch[1].trim() : '';
    console.log("Extracted zone name:", zoneName);

    // Extract advisories from the panel with background color
    const advisories: string[] = [];
    const advisoryMatches = html.match(/<div style="[^"]*background:#cdcdcd[^"]*">([^<]+)<\/div>/g);
    if (advisoryMatches) {
      advisoryMatches.forEach(match => {
        const advisoryText = match.replace(/<[^>]+>/g, '').trim();
        if (advisoryText) {
          advisories.push(advisoryText);
        }
      });
    }
    console.log("Extracted advisories:", advisories);

    // Extract forecast periods dynamically
    const forecast: ForecastPeriod[] = [];
    
    // First, find the detailed forecast body section
    const detailedForecastMatch = html.match(/<div class="panel-body collapsable collapse" id="detailed-forecast-body">([\s\S]*?)<\/div><!-- end of/);
    if (detailedForecastMatch) {
      const detailedForecast = detailedForecastMatch[1];
      
      // Now find all forecast rows within this section, including those with br tags
      const forecastRows = detailedForecast.match(/<div class="row row-(?:odd|even) row-forecast">([\s\S]*?)(?:<br>)*<\/div>\s*<\/div>/g);
      
      if (forecastRows) {
        forecastRows.forEach(row => {
          // Extract period name and forecast text
          const periodMatch = row.match(/<div class="col-sm-2 forecast-label"><b>([^<]+)<\/b><\/div>/);
          const textMatch = row.match(/<div class="col-sm-10 forecast-text">([^<]+?)(?:<br>)*<\/div>/);
          
          if (periodMatch && textMatch) {
            const periodName = periodMatch[1].trim();
            const text = textMatch[1].trim();
            console.log(`Found forecast for ${periodName}:`, text);
            
            // Extract wind direction and speed
            const windMatch = text.match(/([A-Z]+) wind (\d+)(?:\s+(?:kt\s+)?(?:increasing\s+to|becoming)\s+(\d+))?\s*kt/);
            let windDirection = '';
            let windSpeed = 0;
            
            if (windMatch) {
              windDirection = windMatch[1];
              // If there's a range or change (e.g., "15 kt increasing to 25 kt"), take the higher value
              windSpeed = windMatch[3] ? parseInt(windMatch[3]) : parseInt(windMatch[2]);
            }
            
            // Extract wave height
            const waveMatch = text.match(/Seas (\d+)(?:\s+to\s+(\d+))?\s*ft/);
            let waveHeight = 0;
            
            if (waveMatch) {
              // If there's a range (e.g., "3 to 5 ft"), take the higher value
              waveHeight = waveMatch[2] ? parseInt(waveMatch[2]) : parseInt(waveMatch[1]);
            }
            
            forecast.push({
              name: periodName,
              text: text,  // Store the complete original text
              windDirection,
              windSpeed,
              waveHeight
            });
          }
        });
      }
    }
    
    console.log("Extracted forecast periods:", forecast.length);
    
    // Fall back to extracting synopsis if no forecast periods were found
    if (forecast.length === 0) {
      console.log("No forecast periods found, looking for synopsis");
      const synopsisMatch = html.match(/<div><strong>Synopsis<\/strong>: ([^<]+)<\/div>/);
      if (synopsisMatch) {
        forecast.push({
          name: "Synopsis",
          text: synopsisMatch[1].trim(),
          windDirection: "",
          windSpeed: 0,
          waveHeight: 0
        });
        console.log("Added synopsis as fallback");
      } else {
        console.log("No synopsis found either");
      }
    }

    return {
      zoneName,
      advisories,
      forecast
    };
  } catch (error) {
    console.error('Error parsing marine forecast HTML:', error);
    return {
      zoneName: '',
      advisories: [],
      forecast: []
    };
  }
} 