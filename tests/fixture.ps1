# Local test window. No capture APIs, network connection or Fluxer account.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName PresentationFramework
[xml]$markup = @'
<Window xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation'
        Title='DeckShare test controls' Width='500' Height='320' WindowStartupLocation='CenterScreen'>
  <Grid Margin='20'>
    <Button Name='OpenButton' Content='Share your screen' />
    <TabControl Name='Picker' Visibility='Collapsed'>
      <TabItem Header='Applications' AutomationProperties.Name='Applications'>
        <StackPanel>
          <Button Name='A' Content='Share screen: Demo editor' />
          <Button Name='B' Content='Share screen: Sample slides' />
        </StackPanel>
      </TabItem>
      <TabItem Header='Entire screen' AutomationProperties.Name='Entire screen'>
        <StackPanel>
          <Button Name='C' Content='Share screen: Monitor 1' />
          <Button Name='D' Content='Share screen: Monitor 2' />
        </StackPanel>
      </TabItem>
    </TabControl>
    <Button Name='EndButton' Content='End screen share' Visibility='Collapsed' />
  </Grid>
</Window>
'@
$window = [Windows.Markup.XamlReader]::Load([Xml.XmlNodeReader]::new($markup))
$open = $window.FindName('OpenButton')
$tabs = $window.FindName('Picker')
$stopButton = $window.FindName('EndButton')
$open.Add_Click({
    $open.Visibility = 'Collapsed'
    $tabs.Visibility = 'Visible'
})
foreach ($name in 'A','B','C','D') {
    $window.FindName($name).Add_Click({
        param($sender, $args)
        $tabs.Visibility = 'Collapsed'
        $stopButton.Visibility = 'Visible'
        [Console]::WriteLine($sender.Name)
    })
}
$stopButton.Add_Click({
    $stopButton.Visibility = 'Collapsed'
    $open.Visibility = 'Visible'
})
$window.Add_ContentRendered({ [Console]::WriteLine('ready') })
$window.ShowDialog() | Out-Null
