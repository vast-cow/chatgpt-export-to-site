const dateFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium' });

for (const time of document.querySelectorAll('time[datetime]')) {
  time.textContent = dateFormat.format(new Date(time.dateTime));
}
