class ReportPage extends StatelessWidget {
  const ReportPage({super.key});
  @override
  Widget build(BuildContext context) => TextButton(onPressed: () => context.push('/home'), child: const Text('one'));
}
