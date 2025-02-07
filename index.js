const functions = require('firebase-functions/v1');
const nodemailer = require('nodemailer');
const admin = require('firebase-admin');
require('dotenv').config();

// Initialize Firebase Admin SDK
const firebaseConfig = {
  credential: admin.credential.cert({
    projectId: process.env.PROJECT_ID,
    clientEmail: process.env.CLIENT_EMAIL,
    privateKey: process.env.PRIVATE_KEY.replace(/\\n/g, '\n'),
  }),
  databaseURL: process.env.DATABASE_URL,
};

// Initialize Firebase Admin
admin.initializeApp(firebaseConfig);
const db = admin.database(); // Initialize the database

// Configure Nodemailer
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: 'vemulanarendra0228@gmail.com',
    pass: 'axrl egiy weif fbpk', // Replace with your email password
  },
});

// Helper function to send email
const sendEmail = (subject, message) => {
  const mailOptions = {
    from: 'vemulanarendra0228@gmail.com',
    to: 'vemulanarendra0228@gmail.com, ulaganathan@ehandsenergy.in, Bala@ehandsenergy.in, sabarinathan@ehandsenergy.in', // Replace with your recipient
    subject: subject,
    text: message,
  };
// ulaganathan@ehandsenergy.in, Bala@ehandsenergy.in, sabarinathan@ehandsenergy.in
  transporter.sendMail(mailOptions, (error, info) => {
    if (error) {
      console.error('Error sending email:', error);
    } else {
      console.log('Email sent:', info.response);
    }
  });
};
// Store error counts for each site and issue
const errorCounts = {};

// Function to monitor and process the previous hour's data
const processPreviousHourData = async () => {
  Object.keys(errorCounts).forEach((site) => {
    Object.keys(errorCounts[site]).forEach((alert) => {
      errorCounts[site][alert] = 0;
    });
  });

  const devices = [
    "ftb001- Kollar", "stb001- Modaiyur", "nrmsv2f001- Ananthapuram",
    "rmsv3_001- Vengur", "rmsv3_002- Sithalingamadam", "rmsv32_001- Keelathalanur",
    "rmsv33_001- Perumukkal", "rmsv33_002- Agalur",
    "rmsv34_002- Pootai", "rmsv34_003-Siruvanthadu", "rmsv35_002- Puthirampattu",
    "rmsv35_006- Channamahgathihalli KA", "rmsv35_003- Vadalur", "rmsv35_007- Alagarai",
    "rmsv35_008- Kanniyapuram", "rmsv4_001- Melmalaiyanur", "rmsv4_002- Thandavankulam",
    "rmsv35_014- Jenugadde KA", "rmsv35_015- Sindigere KA","rmsv35_005- Nudurupadu-AP","rmsv36_001- Pachalingala-AP"
  ];


// Get the current time in UTC
const nowUTC = new Date();

// Convert UTC time to IST (UTC+5:30)
const nowIST = new Date(nowUTC.getTime()); // Add 5 hours 30 minutes

// Set `nowIST` to the start of the current hour


// Calculate the start and end timestamps for the current hour in IST
const endTimestamp = Math.floor(nowIST.getTime() / 1000); // Start of the current hour in seconds
const startTimestamp = endTimestamp - 3599; // End of the current hour (3600 seconds - 1)

// Output
console.log("Now UTC (IST Adjusted):", nowUTC.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
console.log("Start Timestamp (IST):", startTimestamp);
console.log("End Timestamp (IST):", endTimestamp);
 // End of the current hour (3600 seconds - 1)



  let alertData = {};

  for (const device of devices) {
    const site = device.split('-')[0].trim()==="rmsv35_005"?"Nudurupadu-AP":device.split('-')[0].trim()==="rmsv36_001"?"Panchalingla-AP":device.split('-')[0].trim()==="rmsv36_003"?"Laddagiri-AP":device.split('-')[0];
    const dataRef = db.ref(`data/${site}/timestamp`);
    const snapshot = await dataRef
      .orderByKey()
      .startAt(String(startTimestamp))
      .endAt(String(endTimestamp))
      .once('value');

    const data = snapshot.val();

    if (data) {
      for (const [key, value] of Object.entries(data)) {
        let alerts = [];
        // Example condition checks
        if (value.solarVoltage >30&& value.solarCurrent === 0) {
          alerts.push('Solar MPPT issue. Inverter not charging through solar.');
        }
        if (value.solarVoltage > 120) {
          alerts.push('Solar Over-voltage: Surge received or over-voltage.');
        }
        if (value.solarVoltage <= 5 && value.solarCurrent <= 0.5 && isDaytime()) {
          alerts.push('Solar Disconnected: No voltage or current');
        }
        // Process Inverter conditions 
        if (value.inverterVoltage * value.inverterCurrent > 1100) {
          alerts.push('Inverter Overload: Load > 1100W detected.');
        }
        if (value.inverterVoltage > 20 && value.inverterCurrent ===0) {
          alerts.push('Inverter No Load: Voltage present but no current detected.');
        }
        if (value.inverterVoltage < 20 && value.inverterCurrent < 0.5) {
          alerts.push('Inverter Failure: No voltage or current detected.');
        }
        if (value.inverterVoltage > 265) {
          alerts.push('Inverter Over-voltage: Voltage > 265V detected.');
        }
        if (value.inverterVoltage < 180&& value.inverterVoltage>120) {
          alerts.push('Inverter Low-voltage: Voltage < 180V detected.');
        }
        // Process Grid conditions
        if (value.gridVoltage <20 && value.gridCurrent ===0) {
          alerts.push('Grid Failure: No voltage or current detected.');
        }
        if (value.gridVoltage > 20 && value.gridCurrent <3 && isNighttime()&&value.batteryVoltage <= 24) {
          alerts.push('Inverter Not Charging Through Grid: Voltage present but no current during night time'); 
        }
        if (value.gridVoltage > 265) {
          alerts.push('Grid Over-voltage: Voltage > 265V detected.');
        }
        if (value.gridVoltage < 180 && value.gridVoltage >120) {
          alerts.push('Grid Low-voltage: Voltage < 180V detected.');
        }
        if (value.gridCurrent > 10) {
          alerts.push('Grid Over-current: Current > 10A detected.');
        }
        // Process Battery conditions
        if (value.batteryVoltage > 23.5 && value.batteryVoltage <= 24) {
          alerts.push('Battery Low: Battery is going  down.');
        }
        if (value.batteryVoltage < 20 && value.batteryVoltage >= 18) {
          alerts.push('Battery Critical: Voltage between 18V and 20V.');
        }
        if (value.batteryVoltage <18) {
          alerts.push('Battery Dead: Voltage < 18V detected.');
        }

        for (const alert of alerts) {
          if (!errorCounts[device]) errorCounts[device] = {};
          if (!errorCounts[device][alert]) errorCounts[device][alert] = 0;

          errorCounts[device][alert] += 1;

          const timestamp = new Date(Number(key) * 1000).toLocaleString();
          if (!alertData[device]) alertData[device] = [];
          alertData[device].push({
            time: timestamp,
            issue: alert,
            jsonData: value,
          });
        }
      }
    }
  }
console.log({"errorCounts":errorCounts})
  // Filter sites with errors having counts above the threshold
  let threshold;
  
  const filteredErrorCounts = Object.keys(errorCounts).reduce((result, site) => {
    const emailPrefix = site.split('-')[0].trim();

    if (emailPrefix === "rmsv35_003" || emailPrefix === "rmsv35_002" || emailPrefix === "rmsv35_017") {
      threshold = 50;
    } else if (emailPrefix === "nrmsv2f001" || emailPrefix.startsWith("rmsv35") || emailPrefix === "rmsv33_002" || emailPrefix === "rmsv32_001") {
      threshold = 9;
    } else {
      threshold = 50; 
    }

    const alerts = errorCounts[site];
    const highAlerts = Object.keys(alerts).filter((alert) => alerts[alert] > threshold);

    if (highAlerts.length > 0) {
      result[site] = highAlerts.reduce((alertResult, alert) => {
        alertResult[alert] = alerts[alert];
        return alertResult;
      }, {});
    }
    return result;
  }, {});
  console.log({"filteredErrorCounts":filteredErrorCounts})

  if (Object.keys(filteredErrorCounts).length > 0) {
    const emailBody = formatFilteredErrorCounts(filteredErrorCounts);
    sendEmail('Hourly Device Alerts', emailBody);
  }
};




const formatTimeWithTimeZone = (date, timeZone) => {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: timeZone,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
};



// Format the filtered error counts into a readable string
const formatFilteredErrorCounts = (errorCounts) => {
  const now = new Date();
  const currentTimeIST = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
  currentTimeIST.setHours(currentTimeIST.getHours() - 5);
currentTimeIST.setMinutes(currentTimeIST.getMinutes() - 30);
 // Set to the top of the current hour
  const startOfPreviousHour = new Date(currentTimeIST.getTime() - 3600000); // Subtract 1 hour
  
  const localTime = formatTimeWithTimeZone(currentTimeIST, 'Asia/Kolkata'); // End time (e.g., 9:00 AM)
  const adjustedTimeFormatted = formatTimeWithTimeZone(startOfPreviousHour, 'Asia/Kolkata'); // Start time (e.g., 8:00 AM)
  
  console.log(`Time Range: ${adjustedTimeFormatted} - ${localTime}`);

  const header = `Alerts Report\nTime: ${adjustedTimeFormatted} - ${localTime}\n\n`;
  const siteDetails = Object.entries(errorCounts)
    .map(([site, alerts]) => {
      const alertDetails = Object.entries(alerts)
        .map(([alert, count]) => `  - ${alert}`)
        .join('\n');
      return `Site: ${site}\nIssues:${alertDetails}`;
    })
    .join('\n\n');

  return header + siteDetails;
};

// Define the cloud function for Pub/Sub trigger
exports.hourlyTask = functions.pubsub
  .schedule('0 * * * *')
  .timeZone('Asia/Kolkata')
  .onRun(async (context) => {
    await processPreviousHourData();
  });

// Helper functions for daytime and nighttime checks
const isDaytime = () => {
  const now = new Date();
  const hour = new Date(now.getTime() + (5.5 * 60 * 60 * 1000)).getUTCHours(); // Adjust to IST
  return hour > 7 && hour < 18;
};

const isNighttime = () => {
  const now = new Date();
  const hour = new Date(now.getTime() + (5.5 * 60 * 60 * 1000)).getUTCHours(); // Adjust to IST
  return hour > 18 || hour < 7;
};

