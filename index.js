const functions = require('firebase-functions/v1');
const admin = require("firebase-admin");
const cors = require("cors");

const corsHandler = cors({ origin: true });


// Initialize Admin SDK
admin.initializeApp();

const {ProcessAllSitesHistoricalData, SingleSiteHistoricalReadings } = require('./scheduler');

// // Scheduled function (runs every hour at minute 0)
// exports.HistoricalDataAutomation = functions.pubsub
//   .schedule('0 * * * *')  // every hour at minute 0
//   .timeZone('Asia/Kolkata')
//   .onRun(async () => {
//     try {
//       const results = await ProcessAllSitesHistoricalData();
//       console.log("HistoricalData processed successfully.");
//       return results;
//     } catch (error) {
//       console.error('Error in scheduled task:', error);
//       throw error;
//     }
//   });

//HTTP function (manual trigger)
exports.HistoricalDataFunction = functions.https.onRequest(async (req, res) => {
    try {
      console.log("Manual trigger received.");
      const results = await ProcessAllSitesHistoricalData();
      res.status(200).json({
        success: true,
        message: "Historical data processed successfully.",
        data: results
      });
    } catch (error) {
      res.status(500).json({
        success: false,
        message: "Failed to process historical data.",
        error: error.message || error.toString()
      });
    }
  });


    exports.SingleSiteHistoricalData = functions.https.onRequest((req, res) => {
  corsHandler(req, res, async () => {
    try {
      const { site } = req.body;
      console.log("Received payload:", req.body);

      if (!site) {
        return res.status(400).json({
          success: false,
          message: "Missing 'site' in request body",
        });
      }

      const results = await SingleSiteHistoricalReadings(site);

      res.status(200).json({
        success: true,
        message: "Historical data processed successfully.",
        data: results,
      });
    } catch (error) {
      console.error("Error in SingleSiteHistoricalData:", error);
      res.status(500).json({
        success: false,
        message: "Failed to process historical data.",
        error: error.message || error.toString(),
      });
    }
  });
});

